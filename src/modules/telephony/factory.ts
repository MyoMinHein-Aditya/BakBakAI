import { ConflictError } from "@/lib/errors";
import type { ServerEnv } from "@/config/env";
import {
  createBolnaAgentClient,
  type BolnaAgentClient,
} from "@/modules/telephony/bolna.agent";
import { createBolnaTelephonyAdapter } from "@/modules/telephony/bolna.adapter";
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

    case "sarvam":
      return createSarvamTelephonyAdapter();
  }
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
