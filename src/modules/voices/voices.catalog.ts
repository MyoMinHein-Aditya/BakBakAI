import type { ServerEnv } from "@/config/env";
import type { VoiceProfileRecord, VoiceProfileWithAvailability } from "@/modules/voices/voices.types";

export type ActiveVoiceProvider = ServerEnv["VOICE_PROVIDER"];

/**
 * Speakers verified to exist in Bolna's `voice_profiles` catalog.
 */
export const BOLNA_VERIFIED_SPEAKERS: ReadonlySet<string> = new Set([
  "priya",
  "amit",
  "ritu",
  "rahul",
  "kavya",
]);

/**
 * Provider-to-speaker capability map.
 * `null` means all Sarvam speakers are supported.
 */
export const PROVIDER_SPEAKER_SUPPORT: Record<ActiveVoiceProvider, ReadonlySet<string> | null> = {
  bolna: BOLNA_VERIFIED_SPEAKERS,
  exotel: null,
  plivo: null,
  demo: null,
  sarvam: null,
};

const PROVIDER_LABELS: Record<ActiveVoiceProvider, string> = {
  bolna: "Bolna",
  exotel: "Exotel",
  plivo: "Plivo",
  demo: "Demo",
  sarvam: "Sarvam",
};

/**
 * Resolves the active `VOICE_PROVIDER` from environment (defaulting to `"demo"`).
 */
export function resolveActiveVoiceProvider(
  rawProvider: string | undefined = process.env.VOICE_PROVIDER
): ActiveVoiceProvider {
  if (
    rawProvider === "bolna" ||
    rawProvider === "exotel" ||
    rawProvider === "plivo" ||
    rawProvider === "demo" ||
    rawProvider === "sarvam"
  ) {
    return rawProvider;
  }
  return "demo";
}

/**
 * Checks whether a speaker ID is supported by the given voice provider.
 */
export function isSpeakerAvailableForProvider(
  speakerId: string,
  voiceProvider: ActiveVoiceProvider = resolveActiveVoiceProvider()
): { available: boolean; unavailableReason: string | null } {
  const supported = PROVIDER_SPEAKER_SUPPORT[voiceProvider];
  if (supported === null) {
    return { available: true, unavailableReason: null };
  }

  const normalized = speakerId.trim().toLowerCase();
  if (supported.has(normalized)) {
    return { available: true, unavailableReason: null };
  }

  return {
    available: false,
    unavailableReason: `Not available with current voice provider (${PROVIDER_LABELS[voiceProvider]})`,
  };
}

/**
 * Annotates a `VoiceProfileRecord` with availability metadata for `voiceProvider`.
 */
export function annotateVoiceAvailability(
  voice: VoiceProfileRecord,
  voiceProvider: ActiveVoiceProvider = resolveActiveVoiceProvider()
): VoiceProfileWithAvailability {
  const availability = isSpeakerAvailableForProvider(voice.speakerId, voiceProvider);
  return {
    ...voice,
    available: availability.available,
    unavailableReason: availability.unavailableReason,
  };
}
