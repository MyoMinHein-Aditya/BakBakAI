import type {
  InitiateCallInput,
  InitiateCallResult,
  TelephonyAdapter,
} from "@/modules/telephony/telephony.types";

export interface DemoTelephonyAdapterOptions {
  /** Simulated per-call delay in ms (capped at 500ms; default 25ms, 0 in tests). */
  delayMs?: number;
}

/**
 * Deterministic, side-effect-free DEMO_SIMULATION telephony adapter.
 * Never sends real Exotel API requests.
 */
export function createDemoTelephonyAdapter(
  options: DemoTelephonyAdapterOptions = {}
): TelephonyAdapter {
  const delayMs = Math.min(Math.max(options.delayMs ?? (process.env.NODE_ENV === "test" ? 0 : 25), 0), 500);

  return {
    provider: "demo-simulator",
    mode: "DEMO_SIMULATION",

    async initiateCall(input: InitiateCallInput): Promise<InitiateCallResult> {
      if (delayMs > 0) {
        await new Promise((resolve) => setTimeout(resolve, delayMs));
      }

      const providerCallSid = `demo-sid-${input.callJobId}-a${input.attemptNo}`;

      // Deterministic test hooks by phone suffix so retries & non-completed outcomes are testable
      if (input.toPhoneE164.endsWith("0001") && input.attemptNo === 1) {
        return {
          provider: "demo-simulator",
          providerCallSid,
          status: "FAILED",
          durationSeconds: 0,
          errorCode: "DEMO_SIMULATED_TRANSIENT_FAILURE",
          errorMessage: "Simulated transient carrier failure on attempt 1",
        };
      }

      if (input.toPhoneE164.endsWith("0002")) {
        return {
          provider: "demo-simulator",
          providerCallSid,
          status: "BUSY",
          durationSeconds: 0,
          errorCode: "DEMO_BUSY",
          errorMessage: "Simulated busy line",
        };
      }

      if (input.toPhoneE164.endsWith("0003")) {
        return {
          provider: "demo-simulator",
          providerCallSid,
          status: "NO_ANSWER",
          durationSeconds: 0,
          errorCode: "DEMO_NO_ANSWER",
          errorMessage: "Simulated no answer",
        };
      }

      const guestLabel = input.guestName?.trim() || "Guest";
      const language = input.languageCode?.trim() || "en-IN";

      return {
        provider: "demo-simulator",
        providerCallSid,
        status: "COMPLETED",
        durationSeconds: 18,
        detectedLanguage: language,
        simulatedTranscript: `[DEMO_SIMULATION] Outbound greeting played for ${guestLabel}. Response requires host/AI review.`,
      };
    },
  };
}
