import { createHmac, timingSafeEqual } from "node:crypto";
import { logger } from "@/lib/logger";
import type {
  InitiateCallInput,
  InitiateCallResult,
  TelephonyAdapter,
} from "@/modules/telephony/telephony.types";

export interface PlivoAdapterConfig {
  /** Plivo Auth ID (the account id that appears in the REST path). */
  authId: string;
  /** Plivo Auth Token. Used for HTTP basic auth and for verifying callback signatures. */
  authToken: string;
  /** The Plivo number calls are placed from, in E.164 (for example +910000000000). */
  fromNumber: string;
  /** Public URL Plivo fetches the call's XML from once the guest answers. */
  answerUrl: string;
  /** Public URL Plivo posts the hangup to. Its signature is checked with the same URL. */
  hangupUrl?: string;
  /** Provider-side limit on the whole call, in seconds. */
  timeLimitSeconds: number;
  /** Seconds Plivo lets the phone ring before giving up. */
  ringSeconds?: number;
  baseUrl?: string;
  fetchFn?: typeof fetch;
  timeoutMs?: number;
}

/** Path of the media WebSocket route, which the answer XML points Plivo at. */
export const PLIVO_MEDIA_PATH = "/api/voice/plivo/media";

const DEFAULT_BASE_URL = "https://api.plivo.com";
const DEFAULT_TIMEOUT_MS = 15_000;
const DEFAULT_RING_SECONDS = 30;

function authHeader(config: Pick<PlivoAdapterConfig, "authId" | "authToken">): string {
  return `Basic ${Buffer.from(`${config.authId}:${config.authToken}`).toString("base64")}`;
}

function accountUrl(baseUrl: string, authId: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/v1/Account/${encodeURIComponent(authId)}`;
}

/**
 * Places an outbound call through Plivo. An HTTP 2xx only means Plivo accepted the request, so
 * the result is INITIATED and the real outcome arrives on the hangup callback. A request that
 * times out is NOT retried, because the call may already be ringing.
 */
export function createPlivoTelephonyAdapter(config: PlivoAdapterConfig): TelephonyAdapter {
  const baseUrl = config.baseUrl ?? DEFAULT_BASE_URL;
  const fetchFn = config.fetchFn ?? fetch;
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;

  return {
    provider: "plivo",
    mode: "LIVE_PROVIDER",
    async initiateCall(input: InitiateCallInput): Promise<InitiateCallResult> {
      const failed = (errorCode: string, errorMessage: string): InitiateCallResult => ({
        provider: "plivo",
        providerCallSid: `plivo-failed-${input.idempotencyKey}`,
        status: "FAILED",
        durationSeconds: null,
        errorCode,
        errorMessage,
      });

      const body: Record<string, unknown> = {
        from: config.fromNumber,
        to: input.toPhoneE164,
        answer_url: config.answerUrl,
        answer_method: "POST",
        time_limit: config.timeLimitSeconds,
        ring_timeout: config.ringSeconds ?? DEFAULT_RING_SECONDS,
      };
      if (config.hangupUrl) {
        body.hangup_url = config.hangupUrl;
        body.hangup_method = "POST";
      }

      try {
        const response = await fetchFn(`${accountUrl(baseUrl, config.authId)}/Call/`, {
          method: "POST",
          headers: {
            Authorization: authHeader(config),
            "Content-Type": "application/json",
            Accept: "application/json",
          },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(timeoutMs),
        });
        const json = (await response.json().catch(() => null)) as {
          request_uuid?: unknown;
          message?: unknown;
          error?: unknown;
        } | null;

        if (!response.ok) {
          const message =
            typeof json?.error === "string"
              ? json.error
              : typeof json?.message === "string"
                ? json.message
                : `Plivo returned HTTP ${response.status}`;
          logger.warn("Plivo call request rejected", { status: response.status });
          return failed(`PLIVO_HTTP_${response.status}`, message.slice(0, 500));
        }

        if (typeof json?.request_uuid !== "string") {
          return failed("PLIVO_NO_REQUEST_UUID", "Plivo accepted the request but returned no request id");
        }
        return {
          provider: "plivo",
          providerCallSid: json.request_uuid,
          status: "INITIATED",
          durationSeconds: null,
        };
      } catch (error) {
        const timedOut = error instanceof Error && error.name === "TimeoutError";
        logger.warn("Plivo call request failed", { timedOut });
        return failed(
          timedOut ? "PLIVO_TIMEOUT" : "PLIVO_NETWORK_ERROR",
          timedOut
            ? "Plivo did not answer in time. The call may still ring, so it was not retried."
            : "Could not reach Plivo"
        );
      }
    },
  };
}

/**
 * Hangs up a live call through `DELETE /Call/{call_uuid}/`. Pass the CallUUID (not the request
 * UUID) when you have it. Plivo returns 204 on success.
 */
export async function hangupPlivoCall(
  config: Pick<PlivoAdapterConfig, "authId" | "authToken" | "baseUrl" | "fetchFn" | "timeoutMs">,
  callUuid: string
): Promise<{ ok: boolean; error?: string }> {
  const fetchFn = config.fetchFn ?? fetch;
  const timeout = config.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const url = `${accountUrl(config.baseUrl ?? DEFAULT_BASE_URL, config.authId)}/Call/${encodeURIComponent(callUuid)}/`;
  try {
    const response = await fetchFn(url, {
      method: "DELETE",
      headers: { Authorization: authHeader(config) },
      signal: AbortSignal.timeout(timeout),
    });
    if (response.status === 204 || response.ok) return { ok: true };
    return { ok: false, error: `Plivo hangup returned HTTP ${response.status}` };
  } catch (error) {
    return { ok: false, error: error instanceof Error ? error.name : "unknown error" };
  }
}

/** The XML Plivo runs when the guest answers: open a bidirectional audio stream to our bridge. */
export function buildPlivoAnswerXml(streamUrl: string): string {
  const escaped = streamUrl
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    "<Response>",
    `<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-l16;rate=16000">${escaped}</Stream>`,
    "</Response>",
  ].join("");
}

/**
 * Proof that a media WebSocket upgrade came from our own answer XML. Plivo does not sign stream
 * connections, so the answer route adds this HMAC (keyed by the Auth Token) to the stream URL and
 * the media route checks it before accepting the socket.
 */
export function plivoStreamToken(authToken: string, requestUuid: string): string {
  return createHmac("sha256", authToken).update(`plivo-media:${requestUuid}`).digest("hex");
}

export function verifyPlivoStreamToken(authToken: string, requestUuid: string, token: string): boolean {
  if (!requestUuid || !token) return false;
  const expected = Buffer.from(plivoStreamToken(authToken, requestUuid), "utf8");
  const actual = Buffer.from(token, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

/**
 * Checks an X-Plivo-Signature-V3 header. For a POST, Plivo signs the callback URL, then "?", then
 * the POST parameters (sorted by name, name and value joined with no separator), then "." and the
 * nonce, with HMAC-SHA256 keyed by the Auth Token, base64 encoded. This handles callback URLs
 * without a query string, which is all BakBak configures. Pass the URL exactly as configured
 * in Plivo (`signedUrl`), not whatever host the request arrived on.
 */
export function verifyPlivoSignatureV3(input: {
  signedUrl: string;
  nonce: string | null;
  signatureHeader: string | null;
  params: Record<string, string>;
  authToken: string;
}): boolean {
  if (!input.nonce || !input.signatureHeader) return false;
  const sortedKeys = Object.keys(input.params).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const payload =
    input.signedUrl + (sortedKeys.length > 0 ? "?" : "") + sortedKeys.map((key) => `${key}${input.params[key]}`).join("") +
    "." +
    input.nonce;
  const expected = createHmac("sha256", input.authToken).update(payload, "utf8").digest("base64");
  const expectedBuf = Buffer.from(expected, "utf8");
  // Plivo may send several signatures, comma separated, while Auth Tokens are rotated.
  return input.signatureHeader
    .split(",")
    .map((candidate) => Buffer.from(candidate.trim(), "utf8"))
    .some((candidate) => candidate.length === expectedBuf.length && timingSafeEqual(candidate, expectedBuf));
}
