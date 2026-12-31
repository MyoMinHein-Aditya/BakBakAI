import { openSttStream, type SarvamConfig } from "@/modules/voice/sarvam";
import type {
  NormalizedSttEvent,
  STTProvider,
  SttStreamHandle,
  SttStreamRequest,
} from "@/modules/voice/providers/contracts";

export class SarvamSTTAdapter implements STTProvider {
  readonly name = "sarvam";
  readonly model: string;
  readonly capabilities = {
    streaming: true,
    supportedSampleRates: [8000, 16000] as const,
    supportedLanguages: ["hi-IN", "en-IN", "ta-IN", "te-IN", "bn-IN", "mr-IN", "gu-IN", "kn-IN"] as const,
  };

  constructor(private readonly config: SarvamConfig) {
    this.model = config.sttModel;
  }

  openStream(
    request: SttStreamRequest,
    onEvent: (event: NormalizedSttEvent) => void
  ): SttStreamHandle {
    const stream = openSttStream(
      this.config,
      request.sampleRate,
      (event) => {
        if (event.type === "speech_start") {
          onEvent({ type: "speech_start" });
        } else if (event.type === "partial") {
          onEvent({ type: "partial", text: event.text, language: request.languageCode });
        } else if (event.type === "final") {
          onEvent({
            type: "final",
            text: event.text,
            language: request.languageCode,
            confidence: null,
          });
        } else if (event.type === "error") {
          onEvent({
            type: "error",
            code: "SARVAM_STT_ERROR",
            message: event.message,
            fatal: event.fatal,
            retryable: !event.fatal,
          });
        } else {
          onEvent({ type: "closed" });
        }
      },
      { languageCode: request.languageCode }
    );

    return {
      sendAudio: (pcm) => stream.sendAudio(pcm),
      close: () => stream.close(),
    };
  }
}
