import {
  BoundedBuffer,
  chunkForExotel,
  parseSampleRate,
  splitSentences,
  type SampleRate,
} from "@/modules/voice/audio";
import { isClosingPhrase } from "@/modules/voice/prompt";
import { exotelStreamProtocol, type StreamProtocol } from "@/modules/voice/stream-protocol";
import type { ChatMessage, SttEvent, SttStream, TtsHandle } from "@/modules/voice/sarvam";

/** What the session needs to know about the call it was started for. */
export interface CallRecord {
  attemptId: string;
  systemPrompt: string;
  openingLine: string;
}

export interface SessionDeps {
  /** Wire format of the provider's media stream. Defaults to Exotel. */
  protocol?: StreamProtocol;
  /**
   * The id the call attempt was saved under, when the provider's stream does not carry it
   * (Plivo: the RequestUUID, passed in the signed stream URL). Otherwise the stream's call id is used.
   */
  providerCallKey?: string;
  /** Sends a text frame to the provider. */
  send(text: string): void;
  /** Closes the provider socket. */
  closeSocket(): void;
  /** Finds the call attempt for a key. */
  loadCall(key: string): Promise<CallRecord | null>;
  markAnswered(attemptId: string, answeredAt: Date, deadlineAt: Date): Promise<void>;
  markEnded(attemptId: string, reason: string): Promise<void>;
  /** Called once the call is over, with the full transcript, to extract the RSVP. */
  finish(info: { callSid: string; attemptId: string; transcript: string; endReason: string }): Promise<void>;
  hangup(callSid: string): Promise<void>;
  openStt(rate: SampleRate, onEvent: (event: SttEvent) => void): SttStream;
  speak(rate: SampleRate, text: string, onPcm: (pcm: Buffer, first: boolean) => void): TtsHandle;
  chat(messages: ChatMessage[]): Promise<string>;
  maxCallSeconds: number;
  now?: () => number;
  log?: (message: string, fields?: Record<string, unknown>) => void;
}

export const GOODBYE_LINE = "ठीक है, आपका बहुत-बहुत धन्यवाद। आपका दिन शुभ हो। नमस्ते!";
export const TIME_UP_LINE = "समय सीमित है, इसलिए आपकी बात लिख ली गई है। बहुत-बहुत धन्यवाद, नमस्ते!";
/** Seconds before the hard limit at which the agent starts closing the call. */
export const WRAP_UP_LEAD_SECONDS = 8;

export type EndReason =
  | "CALLER_ENDED"
  | "AGENT_CLOSED"
  | "MAX_DURATION_REACHED"
  | "BRIDGE_ERROR"
  | "UNSUPPORTED_AUDIO";

export class CallSession {
  private callSid: string | null = null;
  private streamSid: string | null = null;
  private rate: SampleRate = 8000;
  private record: CallRecord | null = null;
  private stt: SttStream | null = null;
  private tts: TtsHandle | null = null;
  private history: ChatMessage[] = [];
  private transcript: string[] = [];
  private guestTurns = 0;
  private generation = 0;
  private speaking = false;
  private ended = false;
  private starting = false;
  private closeAfterSpeech: EndReason | null = null;
  private wrapTimer: NodeJS.Timeout | null = null;
  private hardTimer: NodeJS.Timeout | null = null;
  private turnStartedAt = 0;
  private attemptKey: string | null = null;
  private readonly outBuffer = new BoundedBuffer(2_000_000);
  private readonly protocol: StreamProtocol;
  readonly metrics = { timeToFirstAudioMs: [] as number[], droppedMediaFrames: 0 };

  constructor(private readonly deps: SessionDeps) {
    this.protocol = deps.protocol ?? exotelStreamProtocol;
  }

  get isEnded(): boolean {
    return this.ended;
  }
  get currentCallSid(): string | null {
    return this.callSid;
  }

  private log(message: string, fields?: Record<string, unknown>): void {
    this.deps.log?.(message, { callSid: this.callSid, ...fields });
  }
  private now(): number {
    return (this.deps.now ?? Date.now)();
  }

  /** Handles one text frame from the provider. A malformed frame ends the session. */
  async onMessage(raw: string): Promise<void> {
    if (this.ended) return;
    const msg = this.protocol.parse(raw);
    if (!msg) {
      this.log("Malformed frame from provider", { provider: this.protocol.provider });
      await this.end("BRIDGE_ERROR");
      return;
    }
    switch (msg.kind) {
      case "start":
        await this.onStart(msg);
        break;
      case "media":
        this.onMedia(msg.payload);
        break;
      case "stop":
        await this.end("CALLER_ENDED");
        break;
      default:
        break;
    }
  }

  async onSocketClosed(): Promise<void> {
    await this.end("CALLER_ENDED");
  }

  private async onStart(msg: { streamId: string | null; callId: string; sampleRate: string | number | null }): Promise<void> {
    if (this.callSid || this.starting) return; // only one start per connection
    this.starting = true;
    const rate = parseSampleRate(msg.sampleRate);
    this.callSid = msg.callId;
    this.streamSid = msg.streamId;
    this.attemptKey = this.deps.providerCallKey ?? msg.callId;
    if (!rate) {
      // Set sample-rate=16000 (or 8000) on the Voicebot applet URL.
      this.log("Unsupported sample rate", { sampleRate: msg.sampleRate });
      await this.end("UNSUPPORTED_AUDIO");
      return;
    }
    this.rate = rate;

    // The attempt id is saved right after Exotel accepts the call. Wait briefly for it.
    let record: CallRecord | null = null;
    for (let i = 0; i < 6 && !record; i += 1) {
      record = await this.deps.loadCall(this.attemptKey);
      if (!record) await new Promise((r) => setTimeout(r, 500));
    }
    if (!record) {
      this.log("No matching call attempt for this stream");
      await this.end("BRIDGE_ERROR");
      return;
    }
    this.record = record;
    this.history = [{ role: "system", content: record.systemPrompt }];

    const answeredAt = new Date(this.now());
    const deadlineAt = new Date(answeredAt.getTime() + this.deps.maxCallSeconds * 1000);
    await this.deps.markAnswered(record.attemptId, answeredAt, deadlineAt);
    this.armDeadline();

    this.stt = this.deps.openStt(rate, (event) => void this.onStt(event));
    await this.say(record.openingLine, true);
  }

  private armDeadline(): void {
    const total = this.deps.maxCallSeconds * 1000;
    this.wrapTimer = setTimeout(
      () => void this.wrapUp(),
      Math.max(0, total - WRAP_UP_LEAD_SECONDS * 1000)
    );
    this.hardTimer = setTimeout(() => void this.end("MAX_DURATION_REACHED"), total);
  }

  /** Asks the conversation to close, a few seconds before the hard limit. */
  private async wrapUp(): Promise<void> {
    if (this.ended) return;
    this.generation += 1;
    this.interruptSpeech();
    this.closeAfterSpeech = "MAX_DURATION_REACHED";
    await this.say(TIME_UP_LINE, false);
  }

  private onMedia(payload: string): void {
    if (!this.stt || this.ended) return;
    const pcm = Buffer.from(payload, "base64");
    if (pcm.length === 0) return;
    // Bounded: if STT is not keeping up we drop frames instead of growing memory.
    if (!this.outBuffer.push(pcm)) {
      this.metrics.droppedMediaFrames += 1;
      this.outBuffer.drain();
      return;
    }
    for (const chunk of this.outBuffer.drain()) this.stt.sendAudio(chunk);
  }

  private async onStt(event: SttEvent): Promise<void> {
    if (this.ended) return;
    if (event.type === "speech_start" && this.speaking && !this.closeAfterSpeech) {
      // Barge-in: stop talking, drop queued audio, forget the stale reply.
      this.generation += 1;
      this.interruptSpeech();
      this.log("Barge-in");
    } else if (event.type === "final") {
      await this.onGuestSaid(event.text);
    } else if (event.type === "error" && event.fatal) {
      this.log("STT failed", { message: event.message });
      await this.end("BRIDGE_ERROR");
    }
  }

  private interruptSpeech(): void {
    this.tts?.cancel();
    this.tts = null;
    this.speaking = false;
    if (this.streamSid !== null || this.callSid) this.deps.send(this.protocol.clear(this.streamSid));
  }

  private async onGuestSaid(text: string): Promise<void> {
    if (this.closeAfterSpeech) return; // already closing
    this.guestTurns += 1;
    this.turnStartedAt = this.now();
    const mine = (this.generation += 1);
    this.transcript.push(`user: ${text}`);
    this.history.push({ role: "user", content: text });

    // A goodbye ends the call, but only once they have had a chance to answer.
    if (this.guestTurns >= 2 && isClosingPhrase(text)) {
      this.closeAfterSpeech = "AGENT_CLOSED";
      await this.say(GOODBYE_LINE, false);
      return;
    }

    let reply: string;
    try {
      reply = await this.deps.chat(this.history);
    } catch (error) {
      this.log("LLM failed", { error: error instanceof Error ? error.message : "unknown" });
      await this.end("BRIDGE_ERROR");
      return;
    }
    if (mine !== this.generation || this.ended) return; // guest spoke again, reply is stale
    this.history.push({ role: "assistant", content: reply });
    await this.say(reply, false);
  }

  /** Speaks text sentence by sentence. Stops early if the generation changes (barge-in). */
  private async say(text: string, isOpening: boolean): Promise<void> {
    this.transcript.push(`assistant: ${text}`);
    if (isOpening) this.history.push({ role: "assistant", content: text });
    const mine = this.generation;
    this.speaking = true;
    let first = true;
    try {
      for (const sentence of splitSentences(text)) {
        if (mine !== this.generation || this.ended) return;
        const handle = this.deps.speak(this.rate, sentence, (pcm) => {
          if (mine !== this.generation || this.ended) return;
          if (first && this.turnStartedAt) {
            this.metrics.timeToFirstAudioMs.push(this.now() - this.turnStartedAt);
            this.turnStartedAt = 0;
          }
          first = false;
          for (const chunk of chunkForExotel(pcm, this.rate)) {
            this.deps.send(this.protocol.media(this.streamSid, chunk.toString("base64"), this.rate));
          }
        });
        this.tts = handle;
        await handle.done;
      }
    } catch (error) {
      this.log("TTS failed", { error: error instanceof Error ? error.message : "unknown" });
      await this.end("BRIDGE_ERROR");
      return;
    }
    if (mine !== this.generation || this.ended) return;
    this.speaking = false;
    if (this.closeAfterSpeech) {
      // Let the last audio play out before hanging up.
      const reason = this.closeAfterSpeech;
      setTimeout(() => void this.end(reason), 1500);
    }
  }

  /** Ends the call once. Safe to call from several places at the same time. */
  async end(reason: EndReason): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    if (this.wrapTimer) clearTimeout(this.wrapTimer);
    if (this.hardTimer) clearTimeout(this.hardTimer);
    this.generation += 1;
    this.tts?.cancel();
    this.stt?.close();
    const sid = this.callSid;
    const attempt = this.record?.attemptId ?? null;
    this.log("Call ended", { reason, guestTurns: this.guestTurns });

    if (reason !== "CALLER_ENDED") {
      try {
        const stopFrame = this.protocol.stop(this.streamSid);
        if (stopFrame) this.deps.send(stopFrame);
      } catch {
        /* socket already gone */
      }
      if (sid) await this.deps.hangup(sid).catch(() => undefined);
    }
    this.deps.closeSocket();

    const key = this.attemptKey ?? sid;
    if (attempt) await this.deps.markEnded(attempt, reason).catch(() => undefined);
    if (key && attempt) {
      await this.deps
        .finish({ callSid: key, attemptId: attempt, transcript: this.transcript.join("\n"), endReason: reason })
        .catch((error) => this.log("Saving the outcome failed", { error: error instanceof Error ? error.message : "unknown" }));
    }
  }
}
