import { ConflictError } from "@/lib/errors";
import type { ServerEnv } from "@/config/env";
import {
  createBolnaAgentClient,
  type BolnaAgentClient,
} from "@/modules/telephony/bolna.agent";
import { createBolnaTelephonyAdapter } from "@/modules/telephony/bolna.adapter";
import {
  createExotelTelephonyAdapter,
  exotelStatusCallbackUrl,
} from "@/modules/telephony/exotel.adapter";
import { createPlivoTelephonyAdapter } from "@/modules/telephony/plivo.adapter";
import { createDemoTelephonyAdapter } from "@/modules/telephony/demo.adapter";
import { createSarvamTelephonyAdapter } from "@/modules/telephony/sarvam.adapter";
import type { TelephonyAdapter } from "@/modules/telephony/telephony.types";

type VoiceEnv = Pick<
  ServerEnv,
  | "VOICE_PROVIDER"
  | "BOLNA_API_KEY"
  | "BOLNA_AGENT_ID"
  | "BOLNA_BASE_URL"
  | "BOLNA_FROM_NUMBER"
  | "BOLNA_TELEPHONY_ENABLED"
  | "BOLNA_LLM_MODEL"
  | "BOLNA_TELEPHONY_PROVIDER"
  | "BOLNA_WEBHOOK_SECRET"
  | "NEXT_PUBLIC_APP_URL"
>
  & Partial<
    Pick<
      ServerEnv,
      | "PLIVO_AUTH_ID"
      | "PLIVO_AUTH_TOKEN"
      | "PLIVO_FROM_NUMBER"
      | "PLIVO_TELEPHONY_ENABLED"
      | "EXOTEL_ACCOUNT_SID"
      | "EXOTEL_API_KEY"
      | "EXOTEL_API_TOKEN"
      | "EXOTEL_SUBDOMAIN"
      | "EXOTEL_CALLER_ID"
      | "EXOTEL_APP_ID"
      | "EXOTEL_WEBHOOK_SECRET"
      | "EXOTEL_TELEPHONY_ENABLED"
      | "SARVAM_API_KEY"
      | "MAX_CALL_SECONDS"
    >
  >;

/**
 * Picks the adapter for `VOICE_PROVIDER`. A live provider that is selected but not fully
 * configured is an error. It never falls back to the demo, so nobody thinks calls are real.
 */
export function createTelephonyAdapter(env: VoiceEnv): TelephonyAdapter {
  switch (env.VOICE_PROVIDER) {
    case "demo":
      return createDemoTelephonyAdapter();

    case "bolna": {
      if (!env.BOLNA_TELEPHONY_ENABLED) {
        throw new ConflictError(
          "VOICE_PROVIDER is bolna but BOLNA_TELEPHONY_ENABLED is not true, so no real calls will be placed."
        );
      }
      if (!env.BOLNA_API_KEY) {
        throw new ConflictError("Bolna is not configured. Missing: BOLNA_API_KEY");
      }
      return createBolnaTelephonyAdapter({
        apiKey: env.BOLNA_API_KEY,
        agentId: env.BOLNA_AGENT_ID,
        baseUrl: env.BOLNA_BASE_URL,
        fromNumber: env.BOLNA_FROM_NUMBER,
      });
    }

    case "exotel": {
      if (!env.EXOTEL_TELEPHONY_ENABLED) {
        throw new ConflictError(
          "VOICE_PROVIDER is exotel but EXOTEL_TELEPHONY_ENABLED is not true, so no real calls will be placed."
        );
      }
      const missing = (
        [
          ["EXOTEL_ACCOUNT_SID", env.EXOTEL_ACCOUNT_SID],
          ["EXOTEL_API_KEY", env.EXOTEL_API_KEY],
          ["EXOTEL_API_TOKEN", env.EXOTEL_API_TOKEN],
          ["EXOTEL_CALLER_ID", env.EXOTEL_CALLER_ID],
          ["EXOTEL_APP_ID", env.EXOTEL_APP_ID],
          ["SARVAM_API_KEY", env.SARVAM_API_KEY],
          ...(process.env.NODE_ENV === "production"
            ? ([["EXOTEL_WEBHOOK_SECRET", env.EXOTEL_WEBHOOK_SECRET]] as const)
            : []),
        ] as const
      )
        .filter(([, value]) => !value)
        .map(([name]) => name);
      if (missing.length > 0) {
        throw new ConflictError(`Exotel is not configured. Missing: ${missing.join(", ")}`);
      }
      return createExotelTelephonyAdapter({
        accountSid: env.EXOTEL_ACCOUNT_SID!,
        apiKey: env.EXOTEL_API_KEY!,
        apiToken: env.EXOTEL_API_TOKEN!,
        subdomain: env.EXOTEL_SUBDOMAIN ?? "api.exotel.com",
        callerId: env.EXOTEL_CALLER_ID!,
        appId: env.EXOTEL_APP_ID!,
        statusCallbackUrl: exotelStatusCallbackUrl(
          env.NEXT_PUBLIC_APP_URL,
          env.EXOTEL_WEBHOOK_SECRET
        ),
        // Provider-side cap, a little above ours so our graceful close runs first.
        timeLimitSeconds: (env.MAX_CALL_SECONDS ?? 60) + 30,
      });
    }

    case "plivo": {
      if (!env.PLIVO_TELEPHONY_ENABLED) {
        throw new ConflictError(
          "VOICE_PROVIDER is plivo but PLIVO_TELEPHONY_ENABLED is not true, so no real calls will be placed."
        );
      }
      const missing = (
        [
          ["PLIVO_AUTH_ID", env.PLIVO_AUTH_ID],
          ["PLIVO_AUTH_TOKEN", env.PLIVO_AUTH_TOKEN],
          ["PLIVO_FROM_NUMBER", env.PLIVO_FROM_NUMBER],
        ] as const
      )
        .filter(([, value]) => !value)
        .map(([name]) => name);
      if (missing.length > 0) {
        throw new ConflictError(`Plivo is not configured. Missing: ${missing.join(", ")}`);
      }
      const answerUrl = plivoAnswerUrl(env.NEXT_PUBLIC_APP_URL);
      if (!answerUrl) {
        throw new ConflictError(
          "Plivo must fetch call instructions from a public URL. NEXT_PUBLIC_APP_URL is local, so calls cannot connect."
        );
      }
      return createPlivoTelephonyAdapter({
        authId: env.PLIVO_AUTH_ID!,
        authToken: env.PLIVO_AUTH_TOKEN!,
        fromNumber: env.PLIVO_FROM_NUMBER!,
        answerUrl,
        hangupUrl: plivoHangupUrl(env.NEXT_PUBLIC_APP_URL),
        timeLimitSeconds: (env.MAX_CALL_SECONDS ?? 60) + 30,
      });
    }

    case "sarvam":
      return createSarvamTelephonyAdapter();
  }
}

function isLocalUrl(appUrl: string): boolean {
  const url = new URL(appUrl);
  return url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".local");
}

/** Where Plivo fetches the call's XML. Undefined while the app is only reachable locally. */
export function plivoAnswerUrl(appUrl: string): string | undefined {
  if (isLocalUrl(appUrl)) return undefined;
  return new URL("/api/voice/plivo/answer", new URL(appUrl).origin).toString();
}

/** Where Plivo posts the hangup. Undefined while the app is only reachable locally. */
export function plivoHangupUrl(appUrl: string): string | undefined {
  if (isLocalUrl(appUrl)) return undefined;
  return new URL("/api/v1/webhooks/plivo/hangup", new URL(appUrl).origin).toString();
}

/** Where Bolna posts call updates. Only set when the app is reachable from the internet. */
export function bolnaWebhookUrl(env: Pick<VoiceEnv, "NEXT_PUBLIC_APP_URL" | "BOLNA_WEBHOOK_SECRET">): string | undefined {
  const url = new URL(env.NEXT_PUBLIC_APP_URL);
  const isLocal =
    url.hostname === "localhost" || url.hostname === "127.0.0.1" || url.hostname.endsWith(".local");
  if (isLocal) {
    return undefined;
  }
  const target = new URL("/api/v1/webhooks/bolna", url.origin);
  if (env.BOLNA_WEBHOOK_SECRET) {
    target.searchParams.set("token", env.BOLNA_WEBHOOK_SECRET);
  }
  return target.toString();
}

/** Client that creates the campaign's agent in the host's Bolna account. */
export function createBolnaAgentClientFromEnv(env: VoiceEnv): BolnaAgentClient {
  if (!env.BOLNA_API_KEY) {
    throw new ConflictError("Bolna is not configured. Missing: BOLNA_API_KEY");
  }
  return createBolnaAgentClient({
    apiKey: env.BOLNA_API_KEY,
    baseUrl: env.BOLNA_BASE_URL,
    llmModel: env.BOLNA_LLM_MODEL,
    telephonyProvider: env.BOLNA_TELEPHONY_PROVIDER,
    webhookUrl: bolnaWebhookUrl(env),
  });
}
