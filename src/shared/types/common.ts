export type CallStatus =
  | "QUEUED"
  | "INITIATED"
  | "RINGING"
  | "ANSWERED"
  | "COMPLETED"
  | "FAILED"
  | "BUSY"
  | "NO_ANSWER"
  | "CANCELLED";

export type RsvpStatus =
  | "CONFIRMED"
  | "DECLINED"
  | "MAYBE"
  | "CALLBACK_REQUESTED"
  | "UNCLEAR"
  | "PENDING";

export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiErrorResponse {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;
