import { randomUUID } from "node:crypto";
import {
  BoundedBuffer,
  chunkForExotel,
  computePcm16Rms,
  parseSampleRate,
  splitSentences,
  type SampleRate,
} from "@/modules/voice/audio";
import { exotelStreamProtocol, type StreamProtocol } from "@/modules/voice/stream-protocol";
import { CallLatencyTracker, type TurnLatencySample } from "@/modules/voice/latency";
import {
  buildShortGreetingLine,
  resolveDirectEventQuestion,
  type EventFactsSnapshot,
} from "@/modules/voice/event-categories";
import { isClosingPhrase } from "@/modules/voice/prompt";
import {
  buildConversationMessages,
  buildNaturalClosingLine,
  buildTurnStateContext,
  extractDeterministicHindiRsvpAndCount,
  hasExplicitMaybeEvidence,
  isInvalidOrGenericClosing,
  maskTranscriptForLog,
  recognizeTranscriptSignal,
  resolveStateTransition,
  stripRepeatedGreetingPrefix,
  type ConversationState,
  type TranscriptSignal,
  type TwoStagePhase,
  type UniversalAttendanceStatus,
} from "@/modules/voice/universal-agent";
import type {
  ChatMessage,
  NormalizedSttEvent,
  StructuredVoiceReply,
  SttStreamHandle,
  TtsStreamHandle,
} from "@/modules/voice/providers/contracts";
import type { CallUsageTracker } from "@/modules/voice/usage-ledger";

/** What the session needs to know about the call it was started for. */
export interface CallRecord {
  attemptId: string;
  systemPrompt: string;
  openingLine: string;
  shortGreetingLine?: string;
  identityLine?: string;
  recipientName?: string | null;
  agentGender?: "male" | "female";
  invitationSummary?: string;
  eventFacts?: EventFactsSnapshot;
  languageCode?: string;
  ttsSpeaker?: string;
  ttsModel?: string;
  promptId?: string;
  promptVersion?: string;
  sharedContractVersion?: string;
  campaignPromptLoaded?: boolean;
  eventContextLoaded?: boolean;
  promptAudit?: Record<string, unknown>;
  llmProvider?: string;
  llmModel?: string;
}

export interface SessionDeps {
  /** Wire format of the provider's media stream. Defaults to Exotel. */
  protocol?: StreamProtocol;
  /**
   * The id the call attempt was saved under, when the stream does not carry it (Plivo: the
   * RequestUUID from the signed stream URL). Otherwise the stream's own call id is used.
   */
  providerCallKey?: string;
  /** Sends a text frame to the provider. */
  send(text: string): void;
  /** Closes the Exotel socket. */
  closeSocket(): void;
  loadCall(callSid: string): Promise<CallRecord | null>;
  markAnswered(attemptId: string, answeredAt: Date, deadlineAt: Date): Promise<void>;
  markEnded(attemptId: string, reason: string): Promise<void>;
  /** Called once the call is over, with the full transcript, to extract/persist the RSVP. */
  finish(info: {
    callSid: string;
    attemptId: string;
    transcript: string;
    endReason: string;
    rsvp?: { status: "CONFIRMED" | "DECLINED" | "MAYBE" | "UNCLEAR"; headcount: number | null } | null;
  }): Promise<void>;
  hangup(callSid: string): Promise<void>;
  openStt(
    rate: SampleRate,
    onEvent: (event: NormalizedSttEvent) => void,
    options?: { languageCode?: string }
  ): SttStreamHandle;
  speak(
    rate: SampleRate,
    text: string,
    onPcm: (pcm: Buffer, first: boolean) => void,
    options?: { speaker?: string; languageCode?: string; requestId?: string; signal?: AbortSignal }
  ): TtsStreamHandle;
  chat(messages: ChatMessage[], options?: { signal?: AbortSignal }): Promise<string>;
  chatStructured?(messages: ChatMessage[], options?: { signal?: AbortSignal }): Promise<StructuredVoiceReply>;
  chatStructuredStream?(
    messages: ChatMessage[],
    options?: {
      signal?: AbortSignal;
      onFirstToken?: () => void;
      onSentence?: (sentence: string) => void;
    }
  ): Promise<StructuredVoiceReply & { streamedSentences?: string[] }>;
  usageTracker?: CallUsageTracker;
  maxCallSeconds: number;
  greetingDelayMs?: number;
  /** When true (default for both Web Call and Exotel), AI waits silently until guest speaks first. */
  guestSpeaksFirst?: boolean;
  keepAliveOnTtsError?: boolean;
  onTtsError?: (info: { code: string; message: string; isOpening: boolean }) => void;
  bargeInGraceMs?: number;
  bargeInMinRms?: number;
  now?: () => number;
  log?: (message: string, fields?: Record<string, unknown>) => void;
}

export const GOODBYE_LINE = "ठीक है, आपका बहुत धन्यवाद। आपसे मिलकर अच्छा लगा। नमस्ते!";
export const TIME_UP_LINE = "जी, मैंने आपकी जानकारी नोट कर ली है। अपना कीमती समय देने के लिए बहुत-बहुत धन्यवाद। नमस्ते!";
export const FALLBACK_LLM_LINE =
  "माफ़ कीजिए, मैं आपकी बात ठीक से समझ नहीं पाया। क्या आप कृपया दोबारा बता सकते हैं कि आप आ पाएँगे या नहीं?";
export const MAX_CONSECUTIVE_LLM_FAILURES = 3;
export const DEFAULT_BARGE_IN_GRACE_MS = 1200;
export const DEFAULT_BARGE_IN_MIN_RMS = 1800;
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
  /** The stream's own call id, which hangup needs. */
  private providerCallId: string | null = null;
  private streamSid: string | null = null;
  private rate: SampleRate = 8000;
  private record: CallRecord | null = null;
  private stt: SttStreamHandle | null = null;
  private tts: TtsStreamHandle | null = null;
  private history: ChatMessage[] = [];
  private transcript: string[] = [];
  private guestTurns = 0;
  private consecutiveLlmFailures = 0;
  private sttReconnects = 0;
  private hangupSent = false;
  private convState: ConversationState = "WAITING_FOR_GREETING";
  private twoStagePhase: TwoStagePhase = "WAITING_FOR_GREETING";
  private greetingDelivered = false;
  private pendingGreetingDelivery = false;
  private identityDelivered = false;
  private pendingIdentityDelivery = false;
  private attendanceStatus: UniversalAttendanceStatus = "UNKNOWN";
  private guestCount: number | null = null;
  private greetingSent = false;
  private openingGreetingNormalized = "";
  private introductionDone = false;
  private invitationShared = false;
  private invitationDelivered = false;
  private pendingInvitationDelivery = false;
  private attendanceAnswered = false;
  private guestCountAnswered = false;
  private recentIncomingRms = 0;
  private consecutiveHighEnergyFrames = 0;
  private generation = 0;
  private speaking = false;
  private speakingOpening = false;
  private lastSpokenGeneration = -1;
  private lastSpokenText = "";
  private lastFinalTranscriptText = "";
  private lastFinalTranscriptAt = 0;
  private openingPlaybackPromise: Promise<void> | null = null;
  private ended = false;
  private starting = false;
  private closeAfterSpeech: EndReason | null = null;
  private wrapTimer: NodeJS.Timeout | null = null;
  private hardTimer: NodeJS.Timeout | null = null;
  private closeTimer: NodeJS.Timeout | null = null;
  private markAnsweredPromise: Promise<void> | null = null;
  private readonly abortController = new AbortController();
  private activeTurnPromise: Promise<void> | null = null;
  private cleanupPromise: Promise<void> | null = null;
  private exotelConnectedAt = 0;
  private mediaStartAt = 0;
  private firstAudioReceivedAt = 0;
  private connectedAt = 0;
  private greetingScheduledAt = 0;
  private ttsStartedAt = 0;
  private ttsFirstChunkAt = 0;
  private firstAudioFrameSentAt = 0;
  private llmCompletedAt = 0;
  private turnStartedAt = 0;
  private capturedRsvp: {
    status: "CONFIRMED" | "DECLINED" | "MAYBE" | "UNCLEAR";
    headcount: number | null;
  } | null = null;
  private readonly outBuffer = new BoundedBuffer(2_000_000);
  readonly latency = new CallLatencyTracker();
  readonly metrics = {
    timeToFirstAudioMs: [] as number[],
    llmLatencyMs: [] as number[],
    llmToFirstAudioMs: [] as number[],
    connectedToGreetingScheduledMs: null as number | null,
    greetingScheduledToFirstAudioMs: null as number | null,
    firstGuestTranscriptMs: null as number | null,
    droppedMediaFrames: 0,
    incomingMediaFrames: 0,
    incomingMediaBytes: 0,
    outgoingMediaFrames: 0,
    outgoingMediaBytes: 0,
  };

  constructor(private readonly deps: SessionDeps) {}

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

  private get protocol(): StreamProtocol {
    return this.deps.protocol ?? exotelStreamProtocol;
  }

  /** Handles one text frame from Exotel. A malformed frame ends the session. */
  async onMessage(raw: string): Promise<void> {
    if (this.ended) return;
    const msg = this.protocol.parse(raw);
    if (!msg) {
      this.log("Malformed frame from Exotel");
      await this.end("BRIDGE_ERROR");
      return;
    }
    switch (msg.kind) {
      case "connected":
        this.exotelConnectedAt = this.now();
        this.log("Exotel connected event received", { exotelConnectedAt: this.exotelConnectedAt });
        break;
      case "start":
        await this.onStart({ streamSid: msg.streamId, callSid: msg.callId, sampleRate: msg.sampleRate });
        break;
      case "media":
        this.onMedia(msg.payload);
        break;
      case "stop":
        this.log("Exotel stop event received", { reason: msg.reason ?? "unknown" });
        await this.end("CALLER_ENDED");
        break;
      default:
        break;
    }
  }

  async onSocketClosed(): Promise<void> {
    await this.end("CALLER_ENDED");
  }

  private async onStart(msg: { streamSid: string | null; callSid: string; sampleRate: string | number | null }): Promise<void> {
    if (this.callSid || this.starting) return; // only one start per connection
    this.starting = true;
    const rate = parseSampleRate(msg.sampleRate);
    this.providerCallId = msg.callSid;
    this.callSid = this.deps.providerCallKey ?? msg.callSid;
    this.streamSid = msg.streamSid;
    this.deps.usageTracker?.setCallSid(this.callSid);
    this.log("Exotel start event received", {
      streamSidPrefix: msg.streamSid ? msg.streamSid.slice(0, 8) : null,
      rawSampleRate: msg.sampleRate,
      parsedRate: rate,
    });
    if (!rate) {
      // Set sample-rate=16000 (or 8000) on the Voicebot applet URL.
      this.log("Unsupported sample rate", { sampleRate: msg.sampleRate });
      await this.end("UNSUPPORTED_AUDIO");
      return;
    }
    this.rate = rate;

    // The attempt id is saved right after Exotel accepts the call. Wait briefly for it.
    const ctxStart = this.now();
    let record: CallRecord | null = null;
    for (let i = 0; i < 6 && !record; i += 1) {
      record = await this.deps.loadCall(this.callSid);
      if (!record) await new Promise((r) => setTimeout(r, 500));
    }
    const ctxEnd = this.now();
    this.latency.recordContextRetrieval("redis_cache", ctxStart, ctxEnd);
    if (!record) {
      this.log("No matching call attempt for this stream");
      await this.end("BRIDGE_ERROR");
      return;
    }
    this.record = record;
    this.history = [{ role: "system", content: record.systemPrompt }];
    if (record.promptAudit) {
      this.log("Prompt context audit", record.promptAudit);
    }
    this.connectedAt = this.now();
    this.mediaStartAt = this.connectedAt;

    const answeredAt = new Date(this.connectedAt);
    const deadlineAt = new Date(answeredAt.getTime() + this.deps.maxCallSeconds * 1000);
    // Persist answered state concurrently so DB roundtrip latency does not delay the opening greeting.
    this.markAnsweredPromise = this.deps.markAnswered(record.attemptId, answeredAt, deadlineAt).catch(() => undefined);
    this.armDeadline();

    this.stt = this.deps.openStt(rate, (event) => void this.onStt(event), {
      languageCode: record.languageCode,
    });

    const guestSpeaksFirst = this.deps.guestSpeaksFirst ?? true;
    if (guestSpeaksFirst) {
      this.convState = "WAITING_FOR_GREETING";
      this.twoStagePhase = "WAITING_FOR_GREETING";
      this.greetingSent = false;
      this.greetingDelivered = false;
      this.identityDelivered = false;
      this.invitationDelivered = false;
      this.openingGreetingNormalized = (
        record.shortGreetingLine ?? buildShortGreetingLine(record.recipientName)
      )
        .trim()
        .toLowerCase();
      this.log("Waiting for guest first speech", {
        exotelConnectedAt: this.exotelConnectedAt || null,
        mediaStartAt: this.mediaStartAt,
        convState: this.convState,
        twoStagePhase: this.twoStagePhase,
      });
      return;
    }

    const greetingDelayMs = this.deps.greetingDelayMs ?? 0;
    if (greetingDelayMs > 0) {
      await new Promise((r) => setTimeout(r, greetingDelayMs));
      if (this.ended) return;
    }
    this.greetingScheduledAt = this.now();
    this.metrics.connectedToGreetingScheduledMs = this.greetingScheduledAt - this.connectedAt;
    this.log("Opening greeting scheduled", {
      exotelConnectedAt: this.exotelConnectedAt || null,
      mediaStartAt: this.mediaStartAt,
      firstAudioReceivedAt: this.firstAudioReceivedAt || null,
      connectedToGreetingScheduledMs: this.metrics.connectedToGreetingScheduledMs,
      greetingDelayMs,
    });
    this.greetingSent = true;
    this.greetingDelivered = true;
    this.openingGreetingNormalized = record.openingLine.trim().toLowerCase();
    const openingAsksAttendance = /आ पाए|attend|आएंगे|join|coming|rsvp|aa\s*payenge|aa\s*paayenge/i.test(
      record.openingLine
    );
    const openingHasIntro = /BakBak|असिस्टेंट|assistant|ओर से|behalf|taraf se/i.test(record.openingLine);
    const openingHasInvitation = openingAsksAttendance || /आमंत्रण|invite|invitation|कार्यक्रम/i.test(record.openingLine);
    this.pendingInvitationDelivery = openingHasInvitation;
    this.twoStagePhase = "IDENTITY_PLAYING";
    const openPromise = this.say(record.openingLine, true);
    this.openingPlaybackPromise = openPromise;
    await openPromise;
    if (this.openingPlaybackPromise === openPromise) {
      this.openingPlaybackPromise = null;
    }
    if (!this.ended) {
      this.introductionDone = openingHasIntro;
      this.invitationShared = this.invitationDelivered;
      this.convState = this.invitationDelivered && openingAsksAttendance
        ? "ATTENDANCE_QUESTION"
        : openingHasIntro
          ? "EVENT_INVITATION"
          : "INTRODUCTION";
      this.twoStagePhase = this.invitationDelivered
        ? "WAITING_FOR_RSVP"
        : "WAITING_FOR_ACKNOWLEDGEMENT";
    }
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
    this.interruptSpeech("WRAP_UP");
    this.closeAfterSpeech = "MAX_DURATION_REACHED";
    await this.say(TIME_UP_LINE, false);
  }

  private onMedia(payload: string): void {
    if (!this.stt || this.ended) return;
    const pcm = Buffer.from(payload, "base64");
    if (pcm.length === 0) return;
    if (this.firstAudioReceivedAt === 0) {
      this.firstAudioReceivedAt = this.now();
      this.log("First incoming audio received", {
        mediaStartToFirstAudioMs: this.mediaStartAt ? this.firstAudioReceivedAt - this.mediaStartAt : null,
      });
    }
    const frameRms = computePcm16Rms(pcm);
    const minRms = this.deps.bargeInMinRms ?? DEFAULT_BARGE_IN_MIN_RMS;
    this.recentIncomingRms = this.recentIncomingRms * 0.5 + frameRms * 0.5;
    if (frameRms >= minRms) {
      this.consecutiveHighEnergyFrames += 1;
    } else {
      this.consecutiveHighEnergyFrames = 0;
    }
    this.metrics.incomingMediaFrames += 1;
    this.metrics.incomingMediaBytes += pcm.length;
    if (this.metrics.incomingMediaFrames === 1 || this.metrics.incomingMediaFrames % 100 === 0) {
      this.log("Incoming media progress", {
        frames: this.metrics.incomingMediaFrames,
        bytes: this.metrics.incomingMediaBytes,
      });
    }
    // Bounded: if STT is not keeping up we drop frames instead of growing memory.
    if (!this.outBuffer.push(pcm)) {
      this.metrics.droppedMediaFrames += 1;
      this.outBuffer.drain();
      return;
    }
    for (const chunk of this.outBuffer.drain()) {
      if (this.closeAfterSpeech || this.convState === "CLOSING") {
        // Do not abort an already-authorized closing TTS stream due to STT duration limits.
        continue;
      }
      if (this.deps.usageTracker) {
        const sttGate = this.deps.usageTracker.checkAndRecordSttAudio(chunk.length, this.rate);
        if (!sttGate.allowed) {
          this.log("STT stopped by credit/duration guard", { reason: sttGate.reason });
          if (this.speaking && !this.speakingOpening) {
            this.stt?.close();
            this.closeAfterSpeech = "MAX_DURATION_REACHED";
            return;
          }
          void this.end("MAX_DURATION_REACHED");
          return;
        }
      }
      this.stt.sendAudio(chunk);
    }
  }

  private async onStt(event: NormalizedSttEvent): Promise<void> {
    if (this.ended) return;
    if (event.type === "speech_start" && this.speaking && !this.closeAfterSpeech) {
      const graceMs = this.deps.bargeInGraceMs ?? DEFAULT_BARGE_IN_GRACE_MS;
      const minRms = this.deps.bargeInMinRms ?? DEFAULT_BARGE_IN_MIN_RMS;
      const elapsedSinceTts = this.now() - this.ttsStartedAt;
      // Never cancel the opening greeting or false-trigger on immediate TTS echo.
      if (this.speakingOpening || elapsedSinceTts < graceMs) {
        this.log("Ignored premature speech_start", {
          speakingOpening: this.speakingOpening,
          elapsedSinceTts,
          graceMs,
        });
        return;
      }
      // When live audio frames are streaming, reject low-energy background noise or short echo bursts.
      if (
        this.metrics.incomingMediaFrames > 0 &&
        (this.recentIncomingRms < minRms || this.consecutiveHighEnergyFrames < 3)
      ) {
        this.log("Ignored low-energy speech_start", {
          elapsedSinceTts,
          recentIncomingRms: Math.round(this.recentIncomingRms),
          consecutiveHighEnergyFrames: this.consecutiveHighEnergyFrames,
          minRms,
        });
        return;
      }
      // Genuine guest barge-in: stop talking, drop queued audio, forget the stale reply.
      this.generation += 1;
      this.interruptSpeech("BARGE_IN");
      this.log("Barge-in", {
        elapsedSinceTts,
        recentIncomingRms: Math.round(this.recentIncomingRms),
      });
    } else if (event.type === "partial" && this.speaking && !this.closeAfterSpeech) {
      const graceMs = this.deps.bargeInGraceMs ?? DEFAULT_BARGE_IN_GRACE_MS;
      const minRms = this.deps.bargeInMinRms ?? DEFAULT_BARGE_IN_MIN_RMS;
      const elapsedSinceTts = this.now() - this.ttsStartedAt;
      if (
        this.metrics.incomingMediaFrames > 0 &&
        (this.recentIncomingRms < minRms || this.consecutiveHighEnergyFrames < 3)
      ) {
        return;
      }
      const partialClean = event.text.trim();
      const isEchoPartial =
        partialClean.length >= 3 &&
        this.lastSpokenText.toLowerCase().includes(partialClean.toLowerCase());
      if (!this.speakingOpening && !isEchoPartial && elapsedSinceTts >= graceMs && partialClean.length >= 3) {
        this.generation += 1;
        this.interruptSpeech("BARGE_IN");
        this.log("Barge-in on partial transcript", { elapsedSinceTts });
      }
    } else if (event.type === "final") {
      const cleaned = event.text.trim();
      if (!cleaned) return;
      const nowTs = this.now();
      if (
        cleaned.toLowerCase() === this.lastFinalTranscriptText &&
        nowTs - this.lastFinalTranscriptAt < 1500
      ) {
        this.log("Ignored duplicate STT final transcript", { chars: cleaned.length });
        return;
      }
      this.lastFinalTranscriptText = cleaned.toLowerCase();
      this.lastFinalTranscriptAt = nowTs;
      if (this.speakingOpening && this.openingPlaybackPromise) {
        await this.openingPlaybackPromise.catch(() => undefined);
        if (this.ended) return;
      }
      if (this.activeTurnPromise) {
        await this.activeTurnPromise.catch(() => undefined);
        if (this.ended) return;
      }
      if (this.metrics.firstGuestTranscriptMs === null && this.connectedAt > 0) {
        this.metrics.firstGuestTranscriptMs = this.now() - this.connectedAt;
      }
      this.log("STT final transcript received", {
        chars: cleaned.length,
        firstGuestTranscriptMs: this.metrics.firstGuestTranscriptMs,
        turnTranscriptMs: this.connectedAt > 0 ? this.now() - this.connectedAt : null,
      });
      const turnPromise = this.onGuestSaid(cleaned);
      this.activeTurnPromise = turnPromise;
      try {
        await turnPromise;
      } finally {
        if (this.activeTurnPromise === turnPromise) {
          this.activeTurnPromise = null;
        }
      }
    } else if (event.type === "error" && event.fatal) {
      this.log("STT failed", { message: event.message });
      await this.end("BRIDGE_ERROR");
    } else if (event.type === "closed" && !this.closeAfterSpeech) {
      if (this.sttReconnects < 2 && this.record && !this.ended) {
        this.sttReconnects += 1;
        this.log("STT stream closed; reopening", { attempt: this.sttReconnects });
        this.stt = this.deps.openStt(this.rate, (ev) => void this.onStt(ev), {
          languageCode: this.record.languageCode,
        });
        return;
      }
      this.log("STT stream closed unexpectedly", { reconnectsExhausted: this.sttReconnects });
      await this.end("BRIDGE_ERROR");
    }
  }

  private interruptSpeech(reason = "BARGE_IN"): void {
    this.tts?.cancel(reason);
    this.tts = null;
    this.speaking = false;
    this.speakingOpening = false;
    if (this.streamSid !== null || this.callSid) this.deps.send(this.protocol.clear(this.streamSid));
  }

  private buildNonRepeatingProgressionLine(state: ConversationState): string {
    if (state === "GUEST_COUNT_QUESTION") {
      return "जी, आपके साथ कुल कितने लोग आएँगे?";
    }
    if (state === "ATTENDANCE_QUESTION") {
      return "क्या आप इस कार्यक्रम में आ पाएँगे?";
    }
    if (state === "CLOSING" || state === "COMPLETED") {
      return GOODBYE_LINE;
    }
    return "मैं BakBak.ai की एआई सहायक हूँ, आपको कार्यक्रम के लिए आमंत्रित करने के लिए कॉल किया है। क्या आप आ पाएँगे?";
  }

  private isRepeatedGreetingReply(replyText: string, signal: TranscriptSignal): boolean {
    if (!this.greetingSent || signal.kind === "EXPLICIT_REPEAT_GREETING") return false;
    const norm = replyText.trim().toLowerCase();
    if (!norm) return true;
    if (this.openingGreetingNormalized && norm === this.openingGreetingNormalized) return true;
    // Bare greeting without any invitation or question (e.g. "Hello Mahesh ji.")
    const isBareGreeting =
      norm.length <= 45 &&
      /^(hello|hi|namaste|नमस्ते|हलो|हेलो)/i.test(norm) &&
      !/आ पाए|attend|कितने|people|guest|event|कार्यक्रम|invite|आमंत्रण|धन्यवाद|thank/i.test(norm);
    return isBareGreeting;
  }

  private async onGuestSaid(text: string): Promise<void> {
    if (this.closeAfterSpeech || this.ended || this.abortController.signal.aborted) return; // already closing
    this.guestTurns += 1;
    if (this.deps.usageTracker) {
      const turnGate = this.deps.usageTracker.canProcessTurn(this.guestTurns);
      if (!turnGate.allowed) {
        this.log("Turn blocked by guard", { reason: turnGate.reason, turn: this.guestTurns });
        this.closeAfterSpeech = "MAX_DURATION_REACHED";
        await this.say(TIME_UP_LINE, false);
        return;
      }
    }
    this.turnStartedAt = this.now();
    const turnSample = this.latency.startTurn(this.guestTurns, {
      speechEndDetectedAt: this.turnStartedAt,
      exotelAudioReceivedAt: this.turnStartedAt,
      finalTranscriptReceivedAt: this.turnStartedAt,
      contextRetrievalStartedAt: this.connectedAt,
      contextRetrievalCompletedAt: this.connectedAt,
    });
    const mine = (this.generation += 1);
    this.transcript.push(`user: ${text}`);
    this.history.push({ role: "user", content: text });

    const recognizedSignal = recognizeTranscriptSignal(text, this.convState, this.greetingSent);
    const maskedTranscript = maskTranscriptForLog(text);

    // Handle guest floor-yield request ("मुझे कुछ बोलने दो" / "रुको") at any stage without repeating RSVP.
    if (recognizedSignal.kind === "FLOOR_YIELD") {
      const yieldLine =
        this.record?.agentGender === "female"
          ? "जी, बिल्कुल। आप बोलिए, मैं सुन रही हूँ।"
          : "जी, बिल्कुल। आप बोलिए, मैं सुन रहा हूँ।";
      this.log("Turn handled deterministically (floor yield)", {
        turnId: this.guestTurns,
        state: this.convState,
        recognizedIntent: recognizedSignal.kind,
        maskedTranscript,
      });
      this.history.push({ role: "assistant", content: yieldLine });
      await this.say(yieldLine, false, turnSample);
      return;
    }

    // Stage 1 (Guest Speaks First): Respond to guest's initial greeting/opening with greeting only.
    if (
      !this.greetingDelivered &&
      (recognizedSignal.kind === "ACKNOWLEDGEMENT" ||
        (this.convState === "WAITING_FOR_GREETING" &&
          !/कब|कहाँ|कहां|venue|date|time|theme|dress|कौन|किसकी|किसने|आऊँगा|आऊँगी|नहीं|शायद|yes|no|maybe/i.test(
            text
          )))
    ) {
      const greetingLine =
        this.record?.shortGreetingLine ?? buildShortGreetingLine(this.record?.recipientName);
      this.greetingSent = true;
      this.pendingGreetingDelivery = true;
      this.convState = "INTRODUCTION";
      this.twoStagePhase = "IDENTITY_PENDING";
      this.log("Turn handled deterministically (guest-first greeting)", {
        turnId: this.guestTurns,
        state: this.convState,
        maskedTranscript,
      });
      this.history.push({ role: "assistant", content: greetingLine });
      await this.say(greetingLine, true, turnSample);
      return;
    }

    // Stage 2: After greeting is delivered, introduce BakBak AI + organizer once without repeating greeting.
    if (
      this.greetingDelivered &&
      !this.identityDelivered &&
      recognizedSignal.kind === "ACKNOWLEDGEMENT"
    ) {
      const identityLine =
        this.record?.identityLine ?? this.record?.openingLine ?? "";
      if (identityLine) {
        this.pendingIdentityDelivery = true;
        this.convState = "EVENT_INVITATION";
        this.twoStagePhase = "WAITING_FOR_ACKNOWLEDGEMENT";
        this.log("Turn handled deterministically (identity & organizer)", {
          turnId: this.guestTurns,
          state: this.convState,
          maskedTranscript,
        });
        this.history.push({ role: "assistant", content: identityLine });
        await this.say(identityLine, false, turnSample);
        return;
      }
    }

    // Handle silence or unintelligible filler without repeating greeting or regressing state.
    if (recognizedSignal.kind === "SILENCE_OR_UNCLEAR") {
      const clarification = this.buildNonRepeatingProgressionLine(this.convState);
      this.log("Turn handled deterministically (silence/unclear)", {
        turnId: this.guestTurns,
        previousState: this.convState,
        validatedNextState: this.convState,
        recognizedIntent: recognizedSignal.kind,
        transitionReason: recognizedSignal.reason,
        greetingSent: this.greetingSent,
        maskedTranscript,
      });
      this.history.push({ role: "assistant", content: clarification });
      await this.say(clarification, false);
      return;
    }

    // Handle deterministic direct event questions from validated context (never RSVP_MAYBE or false fallback).
    // If the utterance also contains an explicit RSVP intent (e.g. "Haan aaunga, venue kya hai?"),
    // let the LLM handle both the RSVP extraction and the question together.
    const hasMixedRsvpSignal =
      /\b(aaunga|aaungi|aayenge|aa\s*raha|aa\s*rahi|confirm|coming|yes|haan|han|nahi|nhi|decline|not\s*coming|maybe|shayad)\b|(?:^|[\s,।!?])(?:हाँ|हां|नहीं|शायद|आऊँगा|आऊँगी|आऊंगा|आऊंगी)(?=$|[\s,।!?])/i.test(
        text
      );
    if (this.record?.eventFacts && recognizedSignal.kind === "QUESTION_OR_RSVP" && !hasMixedRsvpSignal) {
      const direct = resolveDirectEventQuestion(
        text,
        this.record.eventFacts,
        this.record.agentGender
      );
      if (direct.matched) {
        const followUp =
          !this.invitationDelivered && this.record.invitationSummary
            ? ` ${this.record.invitationSummary}`
            : this.invitationDelivered && !this.attendanceAnswered
              ? " क्या आप आ पाएंगे?"
              : "";
        if (!this.invitationDelivered && this.record.invitationSummary) {
          this.pendingInvitationDelivery = true;
          this.twoStagePhase = "INVITATION_PLAYING";
        } else {
          this.twoStagePhase = "ANSWERING_GUEST_QUESTION";
        }
        const directReply = `${direct.answerText}${followUp}`.trim();
        this.convState = this.invitationDelivered
          ? this.attendanceAnswered
            ? this.convState
            : "ATTENDANCE_QUESTION"
          : "EVENT_INVITATION";
        this.log("Direct event question resolved", {
          turnId: this.guestTurns,
          fieldAvailable: direct.fieldAvailable,
          twoStagePhase: this.twoStagePhase,
          state: this.convState,
          maskedTranscript,
        });
        this.history.push({ role: "assistant", content: directReply });
        await this.say(directReply, false, turnSample);
        if (!this.ended) {
          this.twoStagePhase = this.invitationDelivered ? "WAITING_FOR_RSVP" : "WAITING_FOR_ACKNOWLEDGEMENT";
        }
        return;
      }
    }

    // A goodbye ends the call, but only once they have had a chance to answer.
    if (this.guestTurns >= 2 && isClosingPhrase(text)) {
      this.convState = "CLOSING";
      this.closeAfterSpeech = "AGENT_CLOSED";
      await this.say(GOODBYE_LINE, false, turnSample);
      return;
    }

    turnSample.promptAssemblyStartedAt = this.now();
    const turnMessages = buildConversationMessages({
      systemPrompt: this.record?.systemPrompt ?? "",
      history: this.history,
      currentState: this.convState,
      turnStateContext: buildTurnStateContext({
        currentState: this.convState,
        attendanceStatus: this.attendanceStatus,
        guestCount: this.guestCount,
        greetingSent: this.greetingSent,
        introductionDone: this.introductionDone,
        invitationShared: this.invitationDelivered,
        invitationDelivered: this.invitationDelivered,
        attendanceAnswered: this.attendanceAnswered,
        guestCountAnswered: this.guestCountAnswered,
        turnNumber: this.guestTurns,
        recognizedSignal,
      }),
    });
    turnSample.promptAssemblyCompletedAt = this.now();

    let replyText: string;
    const llmStart = this.now();
    turnSample.llmRequestStartedAt = llmStart;
    const callLlmOnce = async (): Promise<string> => {
      if (this.ended || this.abortController.signal.aborted || mine !== this.generation) {
        throw new Error("Turn aborted before LLM call");
      }
      if (this.deps.chatStructuredStream || this.deps.chatStructured) {
        const structured = this.deps.chatStructuredStream
          ? await this.deps.chatStructuredStream(turnMessages, {
              signal: this.abortController.signal,
              onFirstToken: () => {
                if (turnSample.firstLlmTokenAt === null) {
                  turnSample.firstLlmTokenAt = this.now();
                }
              },
              onSentence: () => {
                if (turnSample.firstSentenceGeneratedAt === null) {
                  turnSample.firstSentenceGeneratedAt = this.now();
                }
              },
            })
          : await this.deps.chatStructured!(turnMessages, {
              signal: this.abortController.signal,
            });
        if (turnSample.firstLlmTokenAt === null) turnSample.firstLlmTokenAt = this.now();
        if (turnSample.firstSentenceGeneratedAt === null) turnSample.firstSentenceGeneratedAt = this.now();
        if (this.ended || this.abortController.signal.aborted || mine !== this.generation) {
          return "";
        }
        const llmMs = this.now() - llmStart;
        this.llmCompletedAt = this.now();
        this.metrics.llmLatencyMs.push(llmMs);

        const deterministic = extractDeterministicHindiRsvpAndCount(text);
        let universalAtt: UniversalAttendanceStatus =
          structured.universal_attendance_status ??
          (structured.attendance_status === "YES"
            ? "COMING"
            : structured.attendance_status === "NO"
              ? "NOT_COMING"
              : structured.intent === "RSVP_MAYBE"
                ? "MAYBE"
                : "UNKNOWN");
        if (deterministic.attendanceStatus === "NOT_COMING") {
          universalAtt = "NOT_COMING";
        } else if (deterministic.attendanceStatus === "COMING") {
          universalAtt = "COMING";
        } else if (deterministic.attendanceStatus === "MAYBE") {
          universalAtt = "MAYBE";
        } else if (universalAtt === "MAYBE" && !hasExplicitMaybeEvidence(text)) {
          universalAtt = "UNKNOWN";
        }
        const effectiveCount =
          structured.attendee_count !== null
            ? structured.attendee_count
            : deterministic.guestCount;

        // Store attendance and guest count independently; never overwrite known answers with UNKNOWN.
        // Never treat a bare acknowledgement ("Haan", "Haan boliye aage") as an RSVP confirmation.
        const allowAttendanceUpdate =
          recognizedSignal.kind !== "ACKNOWLEDGEMENT" ||
          deterministic.attendanceStatus === "COMING" ||
          deterministic.attendanceStatus === "NOT_COMING";
        if (allowAttendanceUpdate && universalAtt === "COMING") {
          this.attendanceStatus = "COMING";
          this.attendanceAnswered = true;
          this.twoStagePhase = this.guestCountAnswered ? "CLOSING" : "WAITING_FOR_ATTENDEE_COUNT";
        } else if (allowAttendanceUpdate && universalAtt === "NOT_COMING") {
          this.attendanceStatus = "NOT_COMING";
          this.attendanceAnswered = true;
          this.guestCount = 0;
          this.guestCountAnswered = true;
          this.twoStagePhase = "CLOSING";
        } else if (allowAttendanceUpdate && universalAtt === "MAYBE" && !this.attendanceAnswered) {
          this.attendanceStatus = "MAYBE";
          this.twoStagePhase = "WAITING_FOR_RSVP";
        }

        if (
          effectiveCount !== null &&
          effectiveCount >= 1 &&
          this.attendanceStatus !== "NOT_COMING"
        ) {
          this.guestCount = effectiveCount;
          this.guestCountAnswered = true;
          if (!this.attendanceAnswered) {
            this.attendanceStatus = "COMING";
            this.attendanceAnswered = true;
          }
        }

        if (this.attendanceStatus === "COMING") {
          this.capturedRsvp = { status: "CONFIRMED", headcount: this.guestCount };
        } else if (this.attendanceStatus === "NOT_COMING") {
          this.capturedRsvp = { status: "DECLINED", headcount: 0 };
        } else if (this.attendanceStatus === "MAYBE") {
          this.capturedRsvp = { status: "MAYBE", headcount: null };
        } else if (!this.capturedRsvp) {
          this.capturedRsvp = { status: "UNCLEAR", headcount: null };
        }

        const previousState = this.convState;
        const proposedState: ConversationState =
          structured.next_conversation_state ??
          (structured.should_end_call ? "CLOSING" : this.convState);
        const transition = resolveStateTransition(previousState, proposedState, {
          intent: structured.intent,
          attendanceStatus: this.attendanceStatus,
          guestCount: this.guestCount,
          attendanceAnswered: this.attendanceAnswered,
          guestCountAnswered: this.guestCountAnswered,
          greetingSent: this.greetingSent,
          invitationDelivered: this.invitationDelivered,
          recognizedSignal,
        });
        // Never transition repeatedly into EVENT_INVITATION after invitation playback is already complete.
        let resolvedNextState = transition.nextState;
        let resolvedTransitionReason = transition.reason;
        if (this.invitationDelivered && resolvedNextState === "EVENT_INVITATION") {
          resolvedNextState = "ATTENDANCE_QUESTION";
          resolvedTransitionReason = "INVITATION_ALREADY_DELIVERED_TO_ATTENDANCE";
        }
        this.convState = resolvedNextState;
        if (resolvedNextState !== "WAITING_FOR_GREETING" && resolvedNextState !== "INTRODUCTION") {
          this.introductionDone = true;
        }
        if (resolvedNextState === "EVENT_INVITATION" && !this.invitationDelivered) {
          this.pendingInvitationDelivery = true;
        }

        let finalReplyText = this.greetingSent && recognizedSignal.kind !== "EXPLICIT_REPEAT_GREETING"
          ? stripRepeatedGreetingPrefix(structured.response_text, this.record?.recipientName)
          : structured.response_text;
        let greetingLoopGuarded = false;
        let overrideReason: string | null = null;
        if (this.isRepeatedGreetingReply(finalReplyText, recognizedSignal)) {
          finalReplyText = this.buildNonRepeatingProgressionLine(resolvedNextState);
          greetingLoopGuarded = true;
          overrideReason = "REPEATED_GREETING_GUARDED";
        }
        // Strict Two-Stage Script Control:
        // When the guest acknowledges Turn 1 and the full invitation has not yet been delivered,
        // always deliver the complete Turn 2 invitationSummary in ONE message.
        if (
          !this.invitationDelivered &&
          recognizedSignal.kind === "ACKNOWLEDGEMENT" &&
          this.record?.invitationSummary
        ) {
          finalReplyText = this.record.invitationSummary;
          this.pendingInvitationDelivery = true;
          this.twoStagePhase = "INVITATION_PLAYING";
          overrideReason = "INCOMPLETE_INVITATION_GUARDED";
        } else if (
          !this.invitationDelivered &&
          structured.intent !== "EVENT_QUESTION" &&
          resolvedNextState === "EVENT_INVITATION" &&
          this.record?.invitationSummary &&
          !/invite|आमंत्रित|आमंत्रण|birthday|जन्मदिन|celebration/i.test(finalReplyText)
        ) {
          finalReplyText = this.record.invitationSummary;
          this.pendingInvitationDelivery = true;
          this.twoStagePhase = "INVITATION_PLAYING";
          overrideReason = "INCOMPLETE_INVITATION_GUARDED";
        }

        // Phase 5: Deterministic RSVP confirmation & attendee count handling
        if (
          this.invitationDelivered &&
          this.attendanceStatus === "COMING" &&
          !this.guestCountAnswered
        ) {
          resolvedNextState = "GUEST_COUNT_QUESTION";
          this.convState = "GUEST_COUNT_QUESTION";
          this.twoStagePhase = "WAITING_FOR_ATTENDEE_COUNT";
          if (!/अकेले|कितने\s*लोग|कोई\s*और|kitne\s*log|how\s*many/i.test(finalReplyText)) {
            finalReplyText =
              "बहुत अच्छा! आपकी उपस्थिति नोट कर ली है। क्या आप अकेले आएँगे या आपके साथ कोई और भी होगा?";
            overrideReason = "ATTENDEE_COUNT_PROMPT_ADDED";
          }
        } else if (
          this.invitationDelivered &&
          this.attendanceStatus === "MAYBE" &&
          recognizedSignal.kind !== "EXPLICIT_REPEAT_GREETING" &&
          !/अनिश्चित|शायद|uncertain|maybe|note/i.test(finalReplyText)
        ) {
          finalReplyText = "कोई बात नहीं। क्या मैं आपकी उपस्थिति फिलहाल अनिश्चित दर्ज कर दूँ?";
          overrideReason = "MAYBE_CONFIRMATION_NORMALIZED";
        } else if (
          this.invitationDelivered &&
          this.attendanceStatus === "NOT_COMING" &&
          (resolvedNextState === "CLOSING" || resolvedNextState === "COMPLETED") &&
          !/धन्यवाद|dhanyavaad|dhanyawad|thank|shukriya|शुक्रिया|कोई बात नहीं|koi baat nahi|फिर मिलेंगे/i.test(
            finalReplyText
          )
        ) {
          finalReplyText =
            "कोई बात नहीं। आपका जवाब देने के लिए धन्यवाद। उम्मीद है आगे किसी अवसर पर मुलाकात होगी।";
          overrideReason = "DECLINE_CLOSING_NORMALIZED";
        } else if (
          (this.invitationDelivered || this.identityDelivered) &&
          recognizedSignal.kind === "ACKNOWLEDGEMENT" &&
          /(?:BakBak\s*(?:की|का)\s*(?:AI\s*assistant|एआई\s*सहायक)|(?:AI\s*assistant|एआई\s*सहायक)\s*(?:बोल\s*(?:रही|रहा)\s*हूँ|speaking\s+on\s+behalf)|I'?m\s+an?\s+AI\s+assistant|ओर\s*से\s*.*आमंत्रित)/i.test(
            finalReplyText
          )
        ) {
          finalReplyText = !this.attendanceAnswered
            ? "जी, क्या आप इस कार्यक्रम में आ पाएंगे?"
            : "जी बताइए, क्या मैं आपकी कोई और मदद कर सकती हूँ?";
          overrideReason = "POST_INVITATION_ACK_NORMALIZED";
        }

        const authorizedToClose =
          resolvedNextState === "CLOSING" || resolvedNextState === "COMPLETED";
        if (authorizedToClose) {
          this.twoStagePhase = "CLOSING";
        }

        if (
          authorizedToClose &&
          isInvalidOrGenericClosing(finalReplyText, this.attendanceStatus, this.guestCount)
        ) {
          finalReplyText = buildNaturalClosingLine({
            recipientName: this.record?.recipientName,
            attendanceStatus: this.attendanceStatus,
            guestCount: this.guestCount,
            gender: this.record?.agentGender,
          });
          overrideReason = "CLOSING_CONFIRMATION_NORMALIZED";
        }

        this.log("LLM request completed", {
          callId: this.record?.attemptId ?? null,
          turnId: this.guestTurns,
          turn: this.guestTurns,
          previousState,
          recognizedIntent: recognizedSignal.kind,
          llmProposedIntent: structured.intent,
          llmProposedState: proposedState,
          state: resolvedNextState,
          validatedNextState: resolvedNextState,
          transitionReason: resolvedTransitionReason,
          greetingSent: this.greetingSent,
          invitationDelivered: this.invitationDelivered,
          greetingLoopGuarded,
          overrideReason,
          maskedTranscript,
          redactedResponseText: maskTranscriptForLog(finalReplyText, 160),
          campaignPromptLoaded: this.record?.campaignPromptLoaded ?? false,
          eventContextLoaded: this.record?.eventContextLoaded ?? false,
          llmProvider: this.record?.llmProvider ?? "sarvam",
          llmModel: this.record?.llmModel ?? "sarvam-105b",
          llmOutcome: "ok",
          llmMs,
          replyChars: finalReplyText.length,
          parsedIntent: structured.intent,
          attendanceStatus: this.attendanceStatus,
          attendeeCount: this.guestCount,
          hangupDecision: authorizedToClose ? "CLOSE_AFTER_SPEECH" : "CONTINUE",
        });
        if (authorizedToClose) {
          this.closeAfterSpeech = "AGENT_CLOSED";
        }
        return finalReplyText;
      }
      const plain = await this.deps.chat(turnMessages, { signal: this.abortController.signal });
      if (this.ended || this.abortController.signal.aborted || mine !== this.generation) {
        return "";
      }
      const llmMs = this.now() - llmStart;
      this.llmCompletedAt = this.now();
      this.metrics.llmLatencyMs.push(llmMs);
      const finalPlain = this.isRepeatedGreetingReply(plain, recognizedSignal)
        ? this.buildNonRepeatingProgressionLine(this.convState)
        : plain;
      this.log("LLM request completed", {
        turnId: this.guestTurns,
        turn: this.guestTurns,
        previousState: this.convState,
        recognizedIntent: recognizedSignal.kind,
        greetingSent: this.greetingSent,
        maskedTranscript,
        redactedResponseText: maskTranscriptForLog(finalPlain, 160),
        llmMs,
        replyChars: finalPlain.length,
      });
      return finalPlain;
    };

    try {
      this.log("LLM request started", { turn: this.guestTurns });
      try {
        replyText = await callLlmOnce();
      } catch (firstError) {
        const retryableTop =
          typeof firstError === "object" &&
          firstError !== null &&
          "retryable" in firstError &&
          Boolean((firstError as { retryable?: boolean }).retryable);
        const retryableDetails =
          typeof firstError === "object" &&
          firstError !== null &&
          "details" in firstError &&
          Boolean((firstError as { details?: { retryable?: boolean } }).details?.retryable);
        const isRetryable = retryableTop || retryableDetails;
        if (!isRetryable || mine !== this.generation || this.ended) {
          throw firstError;
        }
        this.log("Retrying transient LLM failure once", {
          turn: this.guestTurns,
          error: firstError instanceof Error ? firstError.message : "unknown",
        });
        replyText = await callLlmOnce();
      }
      this.consecutiveLlmFailures = 0;
    } catch (error) {
      if (this.ended || this.abortController.signal.aborted || mine !== this.generation) {
        return;
      }
      this.consecutiveLlmFailures += 1;
      this.log("LLM failed", {
        turn: this.guestTurns,
        consecutiveFailures: this.consecutiveLlmFailures,
        error: error instanceof Error ? error.message : "unknown",
      });
      if (this.consecutiveLlmFailures >= MAX_CONSECUTIVE_LLM_FAILURES) {
        await this.end("BRIDGE_ERROR");
        return;
      }
      if (mine !== this.generation || this.ended) return;
      this.history.push({ role: "assistant", content: FALLBACK_LLM_LINE });
      await this.say(FALLBACK_LLM_LINE, false);
      return;
    }
    if (mine !== this.generation || this.ended || this.abortController.signal.aborted || !replyText) {
      return; // guest spoke again or call ended, reply is stale
    }
    this.history.push({ role: "assistant", content: replyText });
    await this.say(replyText, false, turnSample);
  }

  /** Speaks text sentence by sentence. Stops early if the generation changes (barge-in). */
  private async say(text: string, isOpening: boolean, turnSample?: TurnLatencySample): Promise<void> {
    if (this.ended || this.abortController.signal.aborted) return;
    const mine = this.generation;
    const normalized = text.trim();
    if (!normalized) return;
    if (this.lastSpokenGeneration === mine && this.lastSpokenText === normalized) {
      this.log("Skipped duplicate TTS request for same turn", { generation: mine });
      return;
    }
    this.lastSpokenGeneration = mine;
    this.lastSpokenText = normalized;

    // Ensure any previous active TTS handle is cancelled before opening a new stream.
    if (this.tts) {
      this.tts.cancel("SUPERSEDED");
      this.tts = null;
    }

    const ttsRequestId = randomUUID();
    let textToSpeak = normalized;
    if (this.deps.usageTracker) {
      const ttsGate = this.deps.usageTracker.checkAndReserveTts(normalized, {
        turnId: isOpening ? 0 : this.guestTurns,
        requestId: ttsRequestId,
      });
      if (!ttsGate.allowed || !ttsGate.trimmedText) {
        this.log("TTS stopped by credit/char guard", {
          ttsRequestId,
          reason: ttsGate.reason,
          isOpening,
        });
        if (ttsGate.reason === "DUPLICATE_TTS_PREVENTED" || ttsGate.reason === "CALL_ENDED") {
          return;
        }
        await this.end("MAX_DURATION_REACHED");
        return;
      }
      textToSpeak = ttsGate.trimmedText;
    }
    this.transcript.push(`assistant: ${textToSpeak}`);
    if (isOpening) this.history.push({ role: "assistant", content: textToSpeak });
    this.speaking = true;
    this.speakingOpening = isOpening;
    this.ttsStartedAt = this.now();
    if (turnSample && turnSample.ttsRequestStartedAt === null) {
      turnSample.ttsRequestStartedAt = this.ttsStartedAt;
    }
    const bytesBefore = this.metrics.outgoingMediaBytes;
    const framesBefore = this.metrics.outgoingMediaFrames;
    let first = true;
    let emittedChars = 0;
    try {
      this.log("TTS request started", {
        ttsRequestId,
        model: this.record?.ttsModel ?? "bulbul:v4-flash",
        speaker: this.record?.ttsSpeaker ?? null,
        isOpening,
        rate: this.rate,
        chars: textToSpeak.length,
      });
      for (const sentence of splitSentences(textToSpeak)) {
        if (mine !== this.generation || this.ended || this.abortController.signal.aborted) {
          this.pendingGreetingDelivery = false;
          this.pendingIdentityDelivery = false;
          this.pendingInvitationDelivery = false;
          if (emittedChars > 0) {
            this.deps.usageTracker?.commitTtsSuccess(emittedChars, { requestId: ttsRequestId });
          } else {
            this.deps.usageTracker?.releaseReservedTts(textToSpeak.length);
          }
          this.log("TTS request cancelled", {
            ttsRequestId,
            model: this.record?.ttsModel ?? "bulbul:v4-flash",
            speaker: this.record?.ttsSpeaker ?? null,
            decodedBytes: this.metrics.outgoingMediaBytes - bytesBefore,
            framesSent: this.metrics.outgoingMediaFrames - framesBefore,
            emittedChars,
            playbackCompleted: false,
            cancellationReason: this.ended ? "CALL_ENDED" : "BARGE_IN",
          });
          return;
        }
        const handle = this.deps.speak(
          this.rate,
          sentence,
          (pcm) => {
            if (mine !== this.generation || this.ended || this.abortController.signal.aborted) return;
            if (first) {
              const nowTs = this.now();
              if (turnSample && turnSample.firstTtsChunkAt === null) {
                turnSample.firstTtsChunkAt = nowTs;
              }
              if (isOpening && this.ttsFirstChunkAt === 0) {
                this.ttsFirstChunkAt = nowTs;
              }
              if (isOpening && this.greetingScheduledAt > 0 && this.metrics.greetingScheduledToFirstAudioMs === null) {
                this.metrics.greetingScheduledToFirstAudioMs = nowTs - this.greetingScheduledAt;
              }
              if (this.turnStartedAt) {
                this.metrics.timeToFirstAudioMs.push(nowTs - this.turnStartedAt);
                this.turnStartedAt = 0;
              }
              if (this.llmCompletedAt > 0) {
                this.metrics.llmToFirstAudioMs.push(nowTs - this.llmCompletedAt);
                this.llmCompletedAt = 0;
              }
            }
            first = false;
            for (const chunk of chunkForExotel(pcm, this.rate)) {
              this.metrics.outgoingMediaFrames += 1;
              this.metrics.outgoingMediaBytes += chunk.length;
              this.deps.send(this.protocol.media(this.streamSid, chunk.toString("base64"), this.rate));
              if (turnSample && turnSample.firstAudioSentToExotelAt === null) {
                turnSample.firstAudioSentToExotelAt = this.now();
                turnSample.playbackStartedAt = turnSample.firstAudioSentToExotelAt;
              }
              if (isOpening && this.firstAudioFrameSentAt === 0) {
                this.firstAudioFrameSentAt = this.now();
                this.log("Greeting latency breakdown", {
                  connectedToStartMs:
                    this.exotelConnectedAt && this.mediaStartAt
                      ? this.mediaStartAt - this.exotelConnectedAt
                      : null,
                  startToGreetingScheduledMs:
                    this.mediaStartAt && this.greetingScheduledAt
                      ? this.greetingScheduledAt - this.mediaStartAt
                      : null,
                  greetingScheduledToTtsStartMs:
                    this.greetingScheduledAt && this.ttsStartedAt
                      ? this.ttsStartedAt - this.greetingScheduledAt
                      : null,
                  ttsStartToFirstChunkMs:
                    this.ttsStartedAt && this.ttsFirstChunkAt
                      ? this.ttsFirstChunkAt - this.ttsStartedAt
                      : null,
                  ttsFirstChunkToFirstFrameSentMs:
                    this.ttsFirstChunkAt && this.firstAudioFrameSentAt
                      ? this.firstAudioFrameSentAt - this.ttsFirstChunkAt
                      : null,
                  totalStartToFirstAudioMs:
                    this.mediaStartAt && this.firstAudioFrameSentAt
                      ? this.firstAudioFrameSentAt - this.mediaStartAt
                      : null,
                });
              }
            }
          },
          {
            speaker: this.record?.ttsSpeaker,
            languageCode: this.record?.languageCode,
            requestId: ttsRequestId,
            signal: this.abortController.signal,
          }
        );
        this.tts = handle;
        await handle.done;
        if (mine === this.generation && !this.ended && !this.abortController.signal.aborted) {
          emittedChars += sentence.length;
        }
      }
      if (mine !== this.generation || this.ended || this.abortController.signal.aborted) {
        this.pendingGreetingDelivery = false;
        this.pendingIdentityDelivery = false;
        this.pendingInvitationDelivery = false;
        if (emittedChars > 0) {
          this.deps.usageTracker?.commitTtsSuccess(emittedChars, { requestId: ttsRequestId });
        } else {
          this.deps.usageTracker?.releaseReservedTts(textToSpeak.length);
        }
        this.log("TTS request cancelled", {
          ttsRequestId,
          model: this.record?.ttsModel ?? "bulbul:v4-flash",
          speaker: this.record?.ttsSpeaker ?? null,
          decodedBytes: this.metrics.outgoingMediaBytes - bytesBefore,
          framesSent: this.metrics.outgoingMediaFrames - framesBefore,
          emittedChars,
          playbackCompleted: false,
          cancellationReason: this.ended ? "CALL_ENDED" : "BARGE_IN",
        });
        return;
      }
      const producedBytes = this.metrics.outgoingMediaBytes - bytesBefore;
      const framesSent = this.metrics.outgoingMediaFrames - framesBefore;
      const audioDurationMs = Math.round((producedBytes / (this.rate * 2)) * 1000);
      if (producedBytes <= 0) {
        throw new Error("TTS completed with zero audio bytes");
      }
      this.deps.usageTracker?.commitTtsSuccess(textToSpeak.length, { requestId: ttsRequestId });
      if (turnSample) {
        turnSample.ttsCompletedAt = this.now();
      }
      this.latency.recordTtsOutcome({ completed: true });
      if (this.pendingGreetingDelivery && !this.greetingDelivered) {
        this.greetingDelivered = true;
        this.pendingGreetingDelivery = false;
      } else if (this.pendingIdentityDelivery && !this.identityDelivered) {
        this.identityDelivered = true;
        this.introductionDone = true;
        this.pendingIdentityDelivery = false;
      } else if (isOpening && !this.identityDelivered) {
        this.identityDelivered = true;
        this.introductionDone = true;
      }
      if (this.pendingInvitationDelivery && !this.invitationDelivered) {
        this.invitationDelivered = true;
        this.invitationShared = true;
        this.pendingInvitationDelivery = false;
        this.twoStagePhase = "WAITING_FOR_RSVP";
      }
      this.log("TTS request completed", {
        ttsRequestId,
        model: this.record?.ttsModel ?? "bulbul:v4-flash",
        speaker: this.record?.ttsSpeaker ?? null,
        success: true,
        isOpening,
        decodedBytes: producedBytes,
        audioDurationMs,
        framesSent,
        playbackCompleted: true,
        cancellationReason: null,
        outgoingMediaFrames: this.metrics.outgoingMediaFrames,
        outgoingMediaBytes: this.metrics.outgoingMediaBytes,
      });
      this.speaking = false;
      this.speakingOpening = false;
      if (this.closeAfterSpeech) {
        const reason = this.closeAfterSpeech;
        const playoutDelayMs = Math.min(8000, Math.max(1500, audioDurationMs + 500));
        this.closeTimer = setTimeout(() => void this.end(reason), playoutDelayMs);
      }
    } catch (error) {
      this.tts = null;
      this.speaking = false;
      this.speakingOpening = false;
      const errMsg = error instanceof Error ? error.message : "unknown";
      const isTimeout = /timed out|stalled/i.test(errMsg);
      this.deps.usageTracker?.recordTtsFailure(isTimeout ? "TIMEOUT" : "ERROR", textToSpeak.length);
      this.latency.recordTtsOutcome({ completed: false, stalled: isTimeout, failed: true });
      this.log("TTS failed", {
        ttsRequestId,
        model: this.record?.ttsModel ?? "bulbul:v4-flash",
        speaker: this.record?.ttsSpeaker ?? null,
        success: false,
        playbackCompleted: false,
        cancellationReason: isTimeout ? "TIMEOUT" : "ERROR",
        error: errMsg,
      });
      if (this.deps.keepAliveOnTtsError) {
        this.deps.onTtsError?.({
          code: isTimeout ? "TTS_TIMEOUT" : "SARVAM_TTS_ERROR",
          message: errMsg,
          isOpening,
        });
        return;
      }
      await this.end("BRIDGE_ERROR");
      return;
    }
  }

  /** Records actual browser audio playback acknowledgement timestamp for latency observability. */
  recordBrowserPlaybackAck(timestampMs?: number): void {
    const ref = this.ttsStartedAt || this.mediaStartAt || this.connectedAt;
    if (ref > 0) {
      const ackAt = timestampMs && timestampMs >= ref ? timestampMs : this.now();
      this.latency.recordBrowserPlaybackAck(ackAt - ref);
    }
  }

  /** Ends the call once. Safe to call from several places at the same time. */
  async end(reason: EndReason): Promise<void> {
    if (this.cleanupPromise) return this.cleanupPromise;
    this.cleanupPromise = this.performEnd(reason);
    return this.cleanupPromise;
  }

  private async performEnd(reason: EndReason): Promise<void> {
    if (this.ended) return;
    this.ended = true;
    if (this.wrapTimer) clearTimeout(this.wrapTimer);
    if (this.hardTimer) clearTimeout(this.hardTimer);
    if (this.closeTimer) clearTimeout(this.closeTimer);
    this.abortController.abort(reason);
    this.deps.usageTracker?.markEnded();
    this.generation += 1;
    this.tts?.cancel("CALL_ENDED");
    this.tts = null;
    this.stt?.close();

    if (this.markAnsweredPromise) {
      await this.markAnsweredPromise.catch(() => undefined);
    }
    const sid = this.callSid;
    const attempt = this.record?.attemptId ?? null;
    this.log("Call ended", {
      reason,
      finalState: this.convState,
      guestTurns: this.guestTurns,
      incomingMediaFrames: this.metrics.incomingMediaFrames,
      incomingMediaBytes: this.metrics.incomingMediaBytes,
      outgoingMediaFrames: this.metrics.outgoingMediaFrames,
      outgoingMediaBytes: this.metrics.outgoingMediaBytes,
      latencySummary: this.latency.summarize(),
      usage: this.deps.usageTracker ? this.deps.usageTracker.snapshot() : undefined,
    });

    if (reason !== "CALLER_ENDED") {
      try {
        const stopFrame = this.protocol.stop(this.streamSid);
        if (stopFrame) this.deps.send(stopFrame);
      } catch {
        /* socket already gone */
      }
      this.log("Hangup decision", {
        callId: attempt,
        hangupDecision: "END_CALL",
        hangupReason: reason,
        duplicatePrevented: this.hangupSent,
      });
      if (sid && !this.hangupSent) {
        this.hangupSent = true;
        await this.deps.hangup(this.providerCallId ?? sid).catch(() => undefined);
      }
    }
    this.deps.closeSocket();

    if (attempt) await this.deps.markEnded(attempt, reason).catch(() => undefined);
    if (sid && attempt) {
      await this.deps
        .finish({
          callSid: sid,
          attemptId: attempt,
          transcript: this.transcript.join("\n"),
          endReason: reason,
          rsvp: this.capturedRsvp,
        })
        .catch((error) => this.log("Saving the outcome failed", { error: error instanceof Error ? error.message : "unknown" }));
    }
  }
}
