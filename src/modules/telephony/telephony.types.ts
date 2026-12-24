import type { CallStatus } from "@/shared/types/common";

export type TelephonyMode = "DEMO_SIMULATION" | "LIVE_PROVIDER";

export interface InitiateCallInput {
  callJobId: string;
  attemptNo: number;
  idempotencyKey: string;
  toPhoneE164: string;
  guestName: string | null;
  scriptTemplate: string | null;
  languageCode: string | null;
  mode: TelephonyMode;
}

export interface InitiateCallResult {
  provider: string;
  providerCallSid: string;
  status: Extract<CallStatus, "COMPLETED" | "FAILED" | "BUSY" | "NO_ANSWER">;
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
