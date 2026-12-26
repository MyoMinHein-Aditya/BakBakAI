import { speak, type SarvamConfig } from "@/modules/voice/sarvam";
import { validateTtsCompatibility } from "@/modules/voice/tts-compatibility";
import {
  NormalizedProviderError,
  type NormalizedTtsChunk,
  type TTSProvider,
  type TtsStreamHandle,
  type TtsSynthesizeRequest,
} from "@/modules/voice/providers/contracts";

export class SarvamTTSAdapter implements TTSProvider {
  readonly name = "sarvam";
  readonly model: string;
  readonly capabilities = {
    streaming: true,
    supportedSampleRates: [8000, 16000] as const,
    outputFormat: "pcm_s16le" as const,
  };

  constructor(private readonly config: SarvamConfig) {
    this.model = config.ttsModel;
  }

  synthesizeStream(
    request: TtsSynthesizeRequest,
    onAudio: (chunk: NormalizedTtsChunk) => void
  ): TtsStreamHandle {
    const resolvedSpeaker = (request.speaker ?? this.config.ttsSpeaker ?? "").trim();
    const compat = validateTtsCompatibility({
      provider: this.name,
      modelId: this.model,
      voiceId: resolvedSpeaker,
      languageCode: request.languageCode ?? "hi-IN",
      outputFormat: "linear16",
      sampleRate: request.sampleRate,
    });
    if (!compat.compatible) {
      return {
        done: Promise.reject(
          new NormalizedProviderError({
            provider: this.name,
            capability: "tts",
            code: "TTS_VOICE_INCOMPATIBLE",
            message: compat.reason,
            retryable: false,
            correlationId: request.correlationId,
          })
        ),
        cancel: () => undefined,
      };
    }

    const handle = speak(
      this.config,
      request.sampleRate,
      request.text,
      (pcm, firstChunk) => {
        onAudio({
          audio: pcm,
          format: "pcm_s16le",
          sampleRate: request.sampleRate,
          channels: 1,
          firstChunk,
        });
      },
      {
        speaker: request.speaker ?? this.config.ttsSpeaker,
        languageCode: request.languageCode,
        timeoutMs: request.timeoutMs,
        requestId: request.requestId,
        signal: request.signal,
      }
    );

    return {
      done: handle.done.catch((error) => {
        throw new NormalizedProviderError({
          provider: this.name,
          capability: "tts",
          code: "SARVAM_TTS_ERROR",
          message: error instanceof Error ? error.message : "Sarvam TTS failed",
          retryable: false,
          correlationId: request.correlationId,
        });
      }),
      cancel: (reason?: string) => handle.cancel(reason),
    };
  }
}
