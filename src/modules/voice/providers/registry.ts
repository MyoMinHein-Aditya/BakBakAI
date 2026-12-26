import { type ServerEnv } from "@/config/env";
import { resolveCanonicalSarvamConfig } from "@/modules/voice/sarvam-config";
import type { LLMProvider, STTProvider, TTSProvider } from "@/modules/voice/providers/contracts";
import { SarvamLLMAdapter } from "@/modules/voice/providers/sarvam-llm.adapter";
import { SarvamSTTAdapter } from "@/modules/voice/providers/sarvam-stt.adapter";
import { SarvamTTSAdapter } from "@/modules/voice/providers/sarvam-tts.adapter";
import type { SarvamConfig } from "@/modules/voice/sarvam";

export type SttProviderFactory = (env: ServerEnv) => STTProvider;
export type LlmProviderFactory = (env: ServerEnv) => LLMProvider;
export type TtsProviderFactory = (env: ServerEnv) => TTSProvider;

export interface AiProviderBundle {
  stt: STTProvider;
  llm: LLMProvider;
  tts: TTSProvider;
}

function requireKey(name: string, value: string | undefined): string {
  if (!value || !value.trim()) {
    throw new Error(`AI provider configuration error: ${name} is required`);
  }
  return value.trim();
}

function sarvamConfigFromEnv(env: ServerEnv): SarvamConfig {
  const canonical = resolveCanonicalSarvamConfig(env);
  return {
    apiKey: requireKey("SARVAM_API_KEY", env.SARVAM_API_KEY),
    baseUrl: env.SARVAM_BASE_URL,
    sttModel: canonical.sttModel,
    ttsModel: canonical.ttsModel,
    ttsSpeaker: canonical.ttsSpeaker,
    llmModel: canonical.llmModel,
  };
}

export class ProviderRegistry {
  private readonly sttFactories = new Map<string, SttProviderFactory>();
  private readonly llmFactories = new Map<string, LlmProviderFactory>();
  private readonly ttsFactories = new Map<string, TtsProviderFactory>();

  registerStt(name: string, factory: SttProviderFactory): this {
    this.sttFactories.set(name.trim().toLowerCase(), factory);
    return this;
  }

  registerLlm(name: string, factory: LlmProviderFactory): this {
    this.llmFactories.set(name.trim().toLowerCase(), factory);
    return this;
  }

  registerTts(name: string, factory: TtsProviderFactory): this {
    this.ttsFactories.set(name.trim().toLowerCase(), factory);
    return this;
  }

  resolve(env: ServerEnv): AiProviderBundle {
    const sttName = (env.STT_PROVIDER || "sarvam").trim().toLowerCase();
    const llmName = (env.LLM_PROVIDER || "sarvam").trim().toLowerCase();
    const ttsName = (env.TTS_PROVIDER || "sarvam").trim().toLowerCase();

    const sttFactory = this.sttFactories.get(sttName);
    if (!sttFactory) {
      throw new Error(`Unsupported STT_PROVIDER "${env.STT_PROVIDER}". Registered: ${[...this.sttFactories.keys()].join(", ")}`);
    }

    const llmFactory = this.llmFactories.get(llmName);
    if (!llmFactory) {
      throw new Error(`Unsupported LLM_PROVIDER "${env.LLM_PROVIDER}". Registered: ${[...this.llmFactories.keys()].join(", ")}`);
    }

    const ttsFactory = this.ttsFactories.get(ttsName);
    if (!ttsFactory) {
      throw new Error(`Unsupported TTS_PROVIDER "${env.TTS_PROVIDER}". Registered: ${[...this.ttsFactories.keys()].join(", ")}`);
    }

    return {
      stt: sttFactory(env),
      llm: llmFactory(env),
      tts: ttsFactory(env),
    };
  }
}

export function createDefaultProviderRegistry(): ProviderRegistry {
  return new ProviderRegistry()
    .registerStt("sarvam", (env) => new SarvamSTTAdapter(sarvamConfigFromEnv(env)))
    .registerTts("sarvam", (env) => new SarvamTTSAdapter(sarvamConfigFromEnv(env)))
    .registerLlm("sarvam", (env) => new SarvamLLMAdapter(sarvamConfigFromEnv(env)));
}
