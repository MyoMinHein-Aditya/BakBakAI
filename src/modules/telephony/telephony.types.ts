import type { CallStatus } from "@/types/common";

export type TelephonyMode = "DEMO_SIMULATION" | "LIVE_PROVIDER";

/** Event details a live provider can pass into the agent prompt. */
export interface CallEventContext {
  eventTitle: string;
  eventStartsAt: Date | null;
  eventVenue: string | null;
  timezone: string;
  hostName: string | null;
}

export interface InitiateCallInput {
  callJobId: string;
  attemptNo: number;
  idempotencyKey: string;
  toPhoneE164: string;
  guestName: string | null;
  scriptTemplate: string | null;
  languageCode: string | null;
  mode: TelephonyMode;
  context?: CallEventContext;
  /** Provider agent for this call, when the provider has agents (Bolna). */
  agentId?: string;
}

export interface InitiateCallResult {
  provider: string;
  providerCallSid: string;
  /**
   * `INITIATED` means a live provider accepted the call and will report the outcome later
   * through its webhook. The other values are final results.
   */
  status: Extract<CallStatus, "INITIATED" | "COMPLETED" | "FAILED" | "BUSY" | "NO_ANSWER">;
  durationSeconds: number | null;
  errorCode?: string;
  errorMessage?: string;
  simulatedTranscript?: string;
  detectedLanguage?: string;
}

export interface TelephonyAdapter {
  readonly provider: string;
  readonly mode: TelephonyMode;
  initiateCall(input: InitiateCallInput): Promise<InitiateCallResult>;
}
