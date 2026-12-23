import { createBolnaVoiceProvider, type BolnaAdapterOptions } from "@/modules/voice-providers/bolna.adapter";
import { createDemoVoiceProvider } from "@/modules/voice-providers/demo.voice-provider";
import {
  resolveVoiceProviderConfig,
  type RawProviderEnv,
} from "@/modules/voice-providers/provider-config";
import { createSarvamVoiceProvider } from "@/modules/voice-providers/sarvam.adapter";
import type { VoiceProvider } from "@/modules/voice-providers/voice-providers.types";

/**
 * Centralized VoiceProvider factory.
 * Switching VOICE_PROVIDER=bolna | sarvam | demo (with its env vars) switches
 * the entire calling adapter without modifying business logic or frontend code.
 */
export function createVoiceProvider(
  rawEnv: RawProviderEnv = process.env,
  bolnaOptions?: BolnaAdapterOptions
): VoiceProvider {
  const config = resolveVoiceProviderConfig(rawEnv);

  switch (config.provider) {
    case "bolna":
      return createBolnaVoiceProvider(config, bolnaOptions);
    case "sarvam":
      return createSarvamVoiceProvider(config);
    case "demo":
      return createDemoVoiceProvider();
  }
}
