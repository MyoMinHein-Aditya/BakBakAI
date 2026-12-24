import { ConflictError } from "@/lib/errors";
import type { TelephonyAdapter } from "@/modules/telephony/telephony.types";

/**
 * Placeholder for the future Sarvam voice provider. Selecting `VOICE_PROVIDER=sarvam`
 * fails with a clear message until this adapter is implemented behind the same interface.
 */
export function createSarvamTelephonyAdapter(): TelephonyAdapter {
  return {
    provider: "sarvam",
    mode: "LIVE_PROVIDER",
    async initiateCall() {
      throw new ConflictError(
        "The Sarvam voice provider is not implemented yet. Set VOICE_PROVIDER to bolna or demo."
      );
    },
  };
}
