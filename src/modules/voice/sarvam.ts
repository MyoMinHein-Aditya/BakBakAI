import WebSocket from "ws";
import { stripWavHeader, type SampleRate } from "@/modules/voice/audio";

export interface SarvamConfig {
  apiKey: string;
  baseUrl: string; // https://api.sarvam.ai
  sttModel: string;
  ttsModel: string;
  ttsSpeaker: string;
  llmModel: string;
}

const wsBase = (baseUrl: string) => baseUrl.replace(/^http/, "ws").replace(/\/+$/, "");

/* ------------------------------ Speech to text ------------------------------ */

export type SttEvent =
  | { type: "speech_start" }
  | { type: "partial"; text: string }
  | { type: "final"; text: string }
  | { type: "error"; message: string; fatal: boolean }
  | { type: "closed" };

export interface SttStream {
  sendAudio(pcm: Buffer): void;
  close(): void;
}

/** Realtime Saaras stream (`/speech-to-text-realtime/ws`), Hindi, VAD endpointing. */
export function openSttStream(
  config: SarvamConfig,
  rate: SampleRate,
  onEvent: (event: SttEvent) => void
): SttStream {
  const params = new URLSearchParams({
    language_code: "hi-IN",
    model: config.sttModel,
    stream_type: "fast",
    mode: "transcribe",
    endpointing: "vad",
    encoding: "linear16",
    sample_rate: String(rate),
    silence_duration_ms: "700",
  });
  const ws = new WebSocket(`${wsBase(config.baseUrl)}/speech-to-text-realtime/ws?${params}`, {
    headers: { "API-SUBSCRIPTION-KEY": config.apiKey },
  });
  const pending: Buffer[] = [];
  let open = false;

  ws.on("open", () => {
    open = true;
    for (const chunk of pending.splice(0)) ws.send(JSON.stringify({ event: "audio_input", audio: chunk.toString("base64") }));
  });
  ws.on("message", (data) => {
    let msg: { event?: string; text?: string; message?: string; is_fatal?: boolean };
    try {
      msg = JSON.parse(data.toString());
    } catch {
      return;
    }
    if (msg.event === "vad.speech_start") onEvent({ type: "speech_start" });
    else if (msg.event === "transcript.partial" && msg.text) onEvent({ type: "partial", text: msg.text });
    else if (msg.event === "transcript.final" && msg.text) onEvent({ type: "final", text: msg.text });
    else if (msg.event === "error") onEvent({ type: "error", message: msg.message ?? "STT error", fatal: Boolean(msg.is_fatal) });
  });
  ws.on("error", () => onEvent({ type: "error", message: "STT connection error", fatal: true }));
  ws.on("close", () => onEvent({ type: "closed" }));

  return {
    sendAudio(pcm) {
      if (!open) {
        if (pending.length < 100) pending.push(pcm); // bounded: ~2 s of audio
        return;
      }
      if (ws.readyState === WebSocket.OPEN) {
        ws.send(JSON.stringify({ event: "audio_input", audio: pcm.toString("base64") }));
      }
    },
    close() {
      try {
        if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ event: "end" }));
        ws.close();
      } catch {
        /* already closed */
      }
    },
  };
}

/* ------------------------------ Text to speech ------------------------------ */

export interface TtsHandle {
  /** Resolves when all audio was delivered. Rejects on error. */
  done: Promise<void>;
  /** Stops now (barge-in). Closes the socket, since TTS has no cancel message. */
  cancel(): void;
}

/**
 * Speaks `text` with Bulbul over WebSocket, returning raw PCM chunks as they arrive.
 * One connection per turn, so cancelling is just closing it.
 */
export function speak(
  config: SarvamConfig,
  rate: SampleRate,
  text: string,
  onPcm: (pcm: Buffer, firstChunk: boolean) => void
): TtsHandle {
  const ws = new WebSocket(
    `${wsBase(config.baseUrl)}/text-to-speech/ws?model=${encodeURIComponent(config.ttsModel)}&send_completion_event=true`,
    { headers: { "Api-Subscription-Key": config.apiKey } }
  );
  let first = true;
  let cancelled = false;

  const done = new Promise<void>((resolve, reject) => {
    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          type: "config",
          data: {
            language_code: "hi-IN",
            speaker: config.ttsSpeaker,
            pace: 1.0,
            speech_sample_rate: rate,
            output_audio_codec: "linear16",
          },
        })
      );
      ws.send(JSON.stringify({ type: "text", data: { text } }));
      ws.send(JSON.stringify({ type: "flush" }));
    });
    ws.on("message", (data) => {
      let msg: { type?: string; data?: { audio?: string; event_type?: string; message?: string } };
      try {
        msg = JSON.parse(data.toString());
      } catch {
        return;
      }
      if (msg.type === "audio" && msg.data?.audio) {
        const pcm = stripWavHeader(Buffer.from(msg.data.audio, "base64"));
        onPcm(pcm, first);
        first = false;
      } else if (msg.type === "event" && msg.data?.event_type === "final") {
        resolve();
        ws.close();
      } else if (msg.type === "error") {
        reject(new Error(`TTS error: ${msg.data?.message ?? "unknown"}`));
        ws.close();
      }
    });
    ws.on("error", () => (cancelled ? resolve() : reject(new Error("TTS connection error"))));
    ws.on("close", () => resolve());
  });

  return {
    done,
    cancel() {
      cancelled = true;
      try {
        ws.close();
      } catch {
        /* ignore */
      }
    },
  };
}

/* ----------------------------------- LLM ----------------------------------- */

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

/** Sarvam chat completion (`/v1/chat/completions`). Not streamed in this version. */
export async function chat(
  config: SarvamConfig,
  messages: ChatMessage[],
  options: { maxTokens?: number; temperature?: number; json?: boolean; fetchFn?: typeof fetch } = {}
): Promise<string> {
  const response = await (options.fetchFn ?? fetch)(`${config.baseUrl}/v1/chat/completions`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.apiKey}` },
    body: JSON.stringify({
      model: config.llmModel,
      messages,
      temperature: options.temperature ?? 0.6,
      max_tokens: options.maxTokens ?? 160,
      stream: false,
      ...(options.json ? { response_format: { type: "json_object" } } : {}),
    }),
    signal: AbortSignal.timeout(12_000),
  });
  if (!response.ok) throw new Error(`Sarvam chat HTTP ${response.status}`);
  const json = (await response.json()) as { choices?: { message?: { content?: string } }[] };
  const text = json.choices?.[0]?.message?.content?.trim();
  if (!text) throw new Error("Sarvam chat returned no text");
  return text;
}
