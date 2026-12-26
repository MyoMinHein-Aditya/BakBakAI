import type { SampleRate, NormalizedAudioFormat } from "@/modules/voice/audio";

export type VoiceIntent =
  | "GREETING"
  | "RSVP_ACCEPT"
  | "RSVP_DECLINE"
  | "RSVP_MAYBE"
  | "EVENT_QUESTION"
  | "UNKNOWN"
  | "GOODBYE";

export interface StructuredVoiceReply {
  response_text: string;
  intent: VoiceIntent;
  attendance_status: "YES" | "NO" | "UNKNOWN";
  attendee_count: number | null;
  requires_clarification: boolean;
  should_end_call: boolean;
  next_conversation_state?:
    | "WAITING_FOR_GREETING"
    | "INTRODUCTION"
    | "EVENT_INVITATION"
    | "EVENT_DETAILS"
    | "ATTENDANCE_QUESTION"
    | "GUEST_COUNT_QUESTION"
    | "CLOSING"
    | "COMPLETED";
  universal_attendance_status?: "COMING" | "NOT_COMING" | "MAYBE" | "UNKNOWN";
}

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export type ProviderCapability = "stt" | "llm" | "tts";

export class NormalizedProviderError extends Error {
  constructor(
    public readonly details: {
      provider: string;
      capability: ProviderCapability;
      code: string;
      message: string;
      retryable: boolean;
      correlationId?: string;
    }
  ) {
    super(details.message);
    this.name = "NormalizedProviderError";
  }
}

/* ----------------------------------- STT ----------------------------------- */

export type NormalizedSttEvent =
  | { type: "speech_start" }
  | { type: "partial"; text: string; language?: string }
  | { type: "final"; text: string; language?: string; confidence?: number | null }
  | { type: "error"; message: string; code?: string; fatal: boolean; retryable?: boolean }
  | { type: "closed" };

export interface SttStreamHandle {
  sendAudio(pcm: Buffer): void;
  close(): void;
}

export interface SttStreamRequest {
  sampleRate: SampleRate;
  languageCode?: string;
  correlationId?: string;
}

export interface STTProvider {
  readonly name: string;
  readonly model: string;
  readonly capabilities: {
    streaming: boolean;
    supportedSampleRates: readonly number[];
    supportedLanguages: readonly string[];
  };
  openStream(
    request: SttStreamRequest,
    onEvent: (event: NormalizedSttEvent) => void
  ): SttStreamHandle;
}

/* ----------------------------------- LLM ----------------------------------- */

export interface LlmGenerateRequest {
  messages: ChatMessage[];
  maxTtsCharsPerResponse?: number;
  temperature?: number;
  correlationId?: string;
  signal?: AbortSignal;
}

export interface LlmGenerateResult {
  reply: StructuredVoiceReply;
  usage: {
    promptTokens: number;
    completionTokens: number;
    totalTokens: number;
  };
  finishReason: "stop" | "length" | "unknown";
  provider: string;
  model: string;
  correlationId?: string;
}

export interface RsvpExtractRequest {
  systemPrompt: string;
  transcript: string;
  correlationId?: string;
}

export interface RsvpExtractResult {
  attending: "yes" | "no" | "maybe" | "callback" | "na";
  guest_count: number | null;
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  readonly capabilities: {
    structuredJson: boolean;
    streaming: boolean;
  };
  generateStructuredReply(request: LlmGenerateRequest): Promise<LlmGenerateResult>;
  extractRsvp(request: RsvpExtractRequest): Promise<RsvpExtractResult>;
}

/* ----------------------------------- TTS ----------------------------------- */

export interface TtsSynthesizeRequest {
  text: string;
  sampleRate: SampleRate;
  languageCode?: string;
  speaker?: string;
  timeoutMs?: number;
  correlationId?: string;
  requestId?: string;
  signal?: AbortSignal;
}

export interface NormalizedTtsChunk {
  audio: Buffer;
  format: NormalizedAudioFormat;
  sampleRate: number;
  channels: 1;
  firstChunk: boolean;
}

export interface TtsStreamHandle {
  done: Promise<void>;
  cancel(reason?: string): void;
}

export interface TTSProvider {
  readonly name: string;
  readonly model: string;
  readonly capabilities: {
    streaming: boolean;
    supportedSampleRates: readonly number[];
    outputFormat: NormalizedAudioFormat;
  };
  synthesizeStream(
    request: TtsSynthesizeRequest,
    onAudio: (chunk: NormalizedTtsChunk) => void
  ): TtsStreamHandle;
}
