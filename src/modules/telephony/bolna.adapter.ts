import { logger } from "@/lib/logger";
import type {
  CallEventContext,
  InitiateCallInput,
  InitiateCallResult,
  TelephonyAdapter,
} from "@/modules/telephony/telephony.types";

export interface BolnaAdapterConfig {
  apiKey: string;
  /** Used when a call does not name its own agent. */
  agentId?: string;
  baseUrl?: string;
  fromNumber?: string;
  /** Injected in tests. */
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_BASE_URL = "https://api.bolna.ai";
const DEFAULT_TIMEOUT_MS = 15_000;

/**
 * Renders the host's script. Supports the same placeholders the frontend preview shows.
 */
export function renderScript(template: string | null, values: Record<string, string>): string {
  if (!template) {
    return "";
  }
  return template.replace(/\{\{\s*([a-zA-Z_]+)\s*\}\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] ?? "" : match
  );
}

function formatDate(date: Date, timezone: string): { date: string; time: string } {
  try {
    return {
      date: new Intl.DateTimeFormat("en-IN", { dateStyle: "full", timeZone: timezone }).format(date),
      time: new Intl.DateTimeFormat("en-IN", { timeStyle: "short", timeZone: timezone }).format(date),
    };
  } catch {
    return { date: date.toISOString().slice(0, 10), time: date.toISOString().slice(11, 16) };
  }
}

/**
 * Variables sent as Bolna `user_data`. Names must match the `{{variables}}` defined in the
 * Bolna agent prompt. `invitation_script` is the host's script with placeholders filled in.
 */
export function buildBolnaUserData(input: InitiateCallInput): Record<string, string> {
  const context: CallEventContext | undefined = input.context;
  const when = context?.eventStartsAt
    ? formatDate(context.eventStartsAt, context.timezone)
    : { date: "", time: "" };

  const values: Record<string, string> = {
    name: input.guestName?.trim() || "there",
    host: context?.hostName?.trim() || "the host",
    event: context?.eventTitle ?? "",
    date: when.date,
    time: when.time,
    venue: context?.eventVenue ?? "",
  };

  return {
    guest_name: values.name ?? "",
    host_name: values.host ?? "",
    event_title: values.event ?? "",
    event_date: values.date ?? "",
    event_time: values.time ?? "",
    event_venue: values.venue ?? "",
    language: input.languageCode ?? "",
    invitation_script: renderScript(input.scriptTemplate, values),
  };
}

/**
 * Live Bolna AI adapter. `POST /call` only queues the call, so the result is `INITIATED`
 * and the final outcome arrives on the Bolna webhook (`/api/v1/webhooks/bolna`).
 */
export function createBolnaTelephonyAdapter(config: BolnaAdapterConfig): TelephonyAdapter {
  const baseUrl = (config.baseUrl ?? DEFAULT_BASE_URL).replace(/\/+$/, "");
  const fetchFn = config.fetchFn ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    provider: "bolna",
    mode: "LIVE_PROVIDER",

    async initiateCall(input: InitiateCallInput): Promise<InitiateCallResult> {
      const agentId = input.agentId ?? config.agentId;
      if (!agentId) {
        return {
          provider: "bolna",
          providerCallSid: `bolna-failed-${input.callJobId}-a${input.attemptNo}`,
          status: "FAILED",
          durationSeconds: 0,
          errorCode: "BOLNA_NO_AGENT",
          errorMessage: "No Bolna agent is set for this call",
        };
      }

      const body: Record<string, unknown> = {
        agent_id: agentId,
        recipient_phone_number: input.toPhoneE164,
        user_data: buildBolnaUserData(input),
      };
      if (config.fromNumber) {
        body.from_phone_number = config.fromNumber;
      }

      let response: Response;
      try {
        response = await fetchFn(`${baseUrl}/call`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${config.apiKey}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
      } catch (error) {
        logger.warn("Bolna call request failed", {
          callJobId: input.callJobId,
          errorMessage: error instanceof Error ? error.message : String(error),
        });
        return {
          provider: "bolna",
          providerCallSid: `bolna-failed-${input.callJobId}-a${input.attemptNo}`,
          status: "FAILED",
          durationSeconds: 0,
          errorCode: "BOLNA_UNREACHABLE",
          errorMessage: "Could not reach Bolna",
        };
      }

      const payload = (await response.json().catch(() => null)) as {
        execution_id?: unknown;
        message?: unknown;
      } | null;

      if (!response.ok || typeof payload?.execution_id !== "string") {
        const message =
          typeof payload?.message === "string" ? payload.message : `Bolna returned ${response.status}`;
        logger.warn("Bolna rejected the call", {
          callJobId: input.callJobId,
          httpStatus: response.status,
        });
        return {
          provider: "bolna",
          providerCallSid: `bolna-failed-${input.callJobId}-a${input.attemptNo}`,
          status: "FAILED",
          durationSeconds: 0,
          errorCode: `BOLNA_HTTP_${response.status}`,
          errorMessage: message.slice(0, 500),
        };
      }

      return {
        provider: "bolna",
        providerCallSid: payload.execution_id,
        status: "INITIATED",
        durationSeconds: null,
      };
    },
  };
}
