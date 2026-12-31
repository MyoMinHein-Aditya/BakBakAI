import { logger } from "@/lib/logger";
import type {
  InitiateCallInput,
  InitiateCallResult,
  TelephonyAdapter,
} from "@/modules/telephony/telephony.types";

export interface ExotelAdapterConfig {
  accountSid: string;
  apiKey: string;
  apiToken: string;
  /** api.exotel.com (Singapore) or api.in.exotel.com (Mumbai). */
  subdomain: string;
  /** Your ExoPhone. */
  callerId: string;
  /** Exotel flow that holds the Voicebot applet. */
  appId: string;
  /** Public URL Exotel posts call updates to. Undefined while running locally. */
  statusCallbackUrl?: string;
  /** Provider-side limit on the whole call, in seconds. */
  timeLimitSeconds: number;
  /** Seconds Exotel lets the guest's phone ring. */
  ringSeconds?: number;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 15_000;

function baseUrl(config: Pick<ExotelAdapterConfig, "subdomain" | "accountSid">): string {
  const host = config.subdomain.replace(/^https?:\/\//, "").replace(/\/+$/, "");
  return `https://${host}/v1/Accounts/${encodeURIComponent(config.accountSid)}`;
}

function authHeader(config: Pick<ExotelAdapterConfig, "apiKey" | "apiToken">): string {
  return `Basic ${Buffer.from(`${config.apiKey.trim()}:${config.apiToken.trim()}`).toString("base64")}`;
}

/** Builds the status callback URL, with the shared secret as a query token. */
export function exotelStatusCallbackUrl(
  appUrl: string,
  secret: string | undefined
): string | undefined {
  const url = new URL(appUrl);
  const isLocal =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".local");
  if (isLocal) return undefined;
  const target = new URL("/api/v1/webhooks/exotel/status", url.origin);
  if (secret) target.searchParams.set("token", secret);
  return target.toString();
}

/** The body of `POST /Calls/connect`. Exotel dials the guest first, then runs the flow. */
export function buildConnectBody(
  config: ExotelAdapterConfig,
  input: Pick<InitiateCallInput, "toPhoneE164" | "callJobId">
): URLSearchParams {
  const body = new URLSearchParams();
  body.set("From", input.toPhoneE164);
  body.set("CallerId", config.callerId);
  body.set(
    "Url",
    `http://my.exotel.com/${config.accountSid}/exoml/start_voice/${config.appId}`
  );
  body.set("CallType", "trans");
  body.set("TimeLimit", String(config.timeLimitSeconds));
  body.set("TimeOut", String(config.ringSeconds ?? 30));
  // Short and free of personal data. Exotel returns it on the status callback.
  body.set("CustomField", input.callJobId.slice(0, 128));
  if (config.statusCallbackUrl) {
    body.set("StatusCallback", config.statusCallbackUrl);
    body.set("StatusCallbackEvents[0]", "terminal");
    body.set("StatusCallbackEvents[1]", "answered");
    body.set("StatusCallbackContentType", "application/json");
  }
  return body;
}

/**
 * Places an outbound call through Exotel. An HTTP 200 only means Exotel accepted the request,
 * so the result is INITIATED and the real outcome arrives on the status callback.
 * A request that times out is NOT retried, because the call may already be ringing.
 */
export function createExotelTelephonyAdapter(config: ExotelAdapterConfig): TelephonyAdapter {
  const fetchFn = config.fetchFn ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    provider: "exotel",
    mode: "LIVE_PROVIDER",
    async initiateCall(input): Promise<InitiateCallResult> {
      const failed = (errorCode: string, errorMessage: string): InitiateCallResult => ({
        provider: "exotel",
        providerCallSid: `exotel-failed-${input.idempotencyKey}`,
        status: "FAILED",
        durationSeconds: null,
        errorCode,
        errorMessage,
      });

      try {
        const response = await fetchFn(`${baseUrl(config)}/Calls/connect.json`, {
          method: "POST",
          headers: {
            Authorization: authHeader(config),
            "Content-Type": "application/x-www-form-urlencoded",
            Accept: "application/json",
          },
          body: buildConnectBody(config, input),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const text = await response.text();
        let json: unknown = null;
        try {
          json = JSON.parse(text);
        } catch {
          json = null;
        }

        if (!response.ok) {
          const message =
            (json as { RestException?: { Message?: string } } | null)?.RestException?.Message ??
            text.match(/<Message>([^<]+)<\/Message>/i)?.[1]?.trim() ??
            `Exotel returned HTTP ${response.status}`;
          logger.warn("Exotel call request rejected", { status: response.status });
          return failed(`EXOTEL_HTTP_${response.status}`, message);
        }

        const sid =
          (json as { Call?: { Sid?: string } } | null)?.Call?.Sid ??
          text.match(/<Sid>([^<]+)<\/Sid>/i)?.[1]?.trim();
        if (!sid) {
          return failed("EXOTEL_NO_CALL_SID", "Exotel accepted the request but returned no call id");
        }
        return {
          provider: "exotel",
          providerCallSid: sid,
          status: "INITIATED",
          durationSeconds: null,
        };
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        logger.warn("Exotel call request failed", { timedOut });
        // Not retried: a timed-out request may still have started a call.
        return failed(
          timedOut ? "EXOTEL_TIMEOUT" : "EXOTEL_NETWORK_ERROR",
          timedOut
            ? "Exotel did not answer in time. The call may still ring, so it was not retried."
            : "Could not reach Exotel"
        );
      }
    },
  };
}

/**
 * Hangs up a live call. Exotel documents this at leg level: list the active legs of the call,
 * then send `Action=hangup` for each. NOTE: the exact ActiveLegs response shape is not in the
 * pages we could read, so it is parsed defensively. Confirm on a real call.
 */
export async function hangupExotelCall(
  config: Pick<
    ExotelAdapterConfig,
    "accountSid" | "apiKey" | "apiToken" | "subdomain" | "fetchFn" | "timeoutMs"
  >,
  callSid: string
): Promise<{
  ok: boolean;
  legsHungUp: number;
  retryable?: boolean;
  errorCode?: string;
  diagnosticCategory?: string;
  httpStatus?: number;
  error?: string;
}> {
  const fetchFn = config.fetchFn ?? fetch;
  const timeout = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const base = `${baseUrl(config)}/Calls/${encodeURIComponent(callSid)}`;
  const headers = { Authorization: authHeader(config), Accept: "application/json" };

  try {
    const legsResponse = await fetchFn(`${base}/ActiveLegs`, {
      headers,
      signal: AbortSignal.timeout(timeout),
    });
    if (!legsResponse.ok) {
      if (legsResponse.status === 401 || legsResponse.status === 403) {
        return {
          ok: false,
          legsHungUp: 0,
          retryable: false,
          errorCode: "EXOTEL_AUTH_FORBIDDEN",
          diagnosticCategory:
            legsResponse.status === 401
              ? "EXOTEL_ACTIVE_LEGS_UNAUTHORIZED"
              : "EXOTEL_ACTIVE_LEGS_FORBIDDEN",
          httpStatus: legsResponse.status,
          error: `ActiveLegs HTTP ${legsResponse.status}: Exotel API key/token lacks ActiveLegs (LWB) permission or subdomain (${config.subdomain}) mismatches account cluster; relying on Voicebot WebSocket close.`,
        };
      }
      return {
        ok: false,
        legsHungUp: 0,
        retryable: legsResponse.status === 429 || legsResponse.status >= 500,
        errorCode: `EXOTEL_HTTP_${legsResponse.status}`,
        diagnosticCategory: "EXOTEL_ACTIVE_LEGS_HTTP_ERROR",
        httpStatus: legsResponse.status,
        error: `ActiveLegs HTTP ${legsResponse.status}`,
      };
    }
    const legs = extractLegSids(await legsResponse.json().catch(() => null));
    let hungUp = 0;
    for (const legSid of legs) {
      const response = await fetchFn(`${base}/Legs/${encodeURIComponent(legSid)}`, {
        method: "PUT",
        headers: { ...headers, "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ Action: "hangup" }),
        signal: AbortSignal.timeout(timeout),
      });
      if (response.ok) hungUp += 1;
    }
    return { ok: legs.length === 0 || hungUp > 0, legsHungUp: hungUp };
  } catch (error) {
    return {
      ok: false,
      legsHungUp: 0,
      error: error instanceof Error ? error.name : "unknown error",
    };
  }
}

/** Finds leg ids in whatever shape the ActiveLegs response uses. */
export function extractLegSids(payload: unknown): string[] {
  const found = new Set<string>();
  const walk = (value: unknown): void => {
    if (Array.isArray(value)) {
      value.forEach(walk);
    } else if (value && typeof value === "object") {
      for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
        if (/^(leg_?sid|sid)$/i.test(key) && typeof inner === "string" && inner.length > 0) {
          found.add(inner);
        } else {
          walk(inner);
        }
      }
    }
  };
  walk(payload);
  return [...found];
}
