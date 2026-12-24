import { createDemoTelephonyAdapter } from "@/modules/telephony";
import {
  interpolateScriptTemplate,
  VOICE_PACKS,
  type NormalizedAgentInput,
  type NormalizedAgentResult,
  type NormalizedCallInput,
  type NormalizedCallResult,
  type NormalizedWebhookEvent,
  type VoiceProvider,
} from "@/modules/voice-providers/voice-providers.types";
import type { CallStatus } from "@/shared/types/common";

/**
 * Wraps the existing DEMO_SIMULATION TelephonyAdapter behind the unified VoiceProvider interface.
 */
export function createDemoVoiceProvider(): VoiceProvider {
  const demo = createDemoTelephonyAdapter();

  return {
    name: "demo",
    capabilities: {
      outboundCalling: true,
      webhooks: true,
      voiceCloning: true,
      callStatusPolling: false,
      supportedVoicePacks: [...VOICE_PACKS],
      supportedModels: [],
    },

    async createAgent(input: NormalizedAgentInput): Promise<NormalizedAgentResult> {
      return {
        provider: "demo",
        providerAgentId: `demo-agent-${input.eventId}`,
        agentName: input.agentName,
      };
    },

    async updateAgent(
      providerAgentId: string,
      input: NormalizedAgentInput
    ): Promise<NormalizedAgentResult> {
      return {
        provider: "demo",
        providerAgentId,
        agentName: input.agentName,
      };
    },

    async createCall(input: NormalizedCallInput): Promise<NormalizedCallResult> {
      const rendered = interpolateScriptTemplate(input.promptTemplate, {
        ...input.variables,
        guestName: input.variables.guestName ?? input.guestName,
      });

      const res = await demo.initiateCall({
        callJobId: input.callJobId,
        attemptNo: input.attemptNo,
        idempotencyKey: input.idempotencyKey,
        toPhoneE164: input.recipientPhoneE164,
        guestName: input.guestName,
        scriptTemplate: rendered,
        languageCode: input.languageCode,
        mode: "DEMO_SIMULATION",
      });

      return {
        provider: "demo",
        providerCallId: res.providerCallSid,
        status: res.status as CallStatus,
        rawStatus: res.status.toLowerCase(),
        queued: false,
      };
    },

    async normalizeWebhook(payload: unknown): Promise<NormalizedWebhookEvent> {
      const record = (payload && typeof payload === "object" ? payload : {}) as Record<
        string,
        unknown
      >;
      const providerCallId =
        typeof record.providerCallId === "string" ? record.providerCallId : "demo-unknown";
      const rawStatus = typeof record.status === "string" ? record.status : "COMPLETED";
      const status = (rawStatus.toUpperCase() as CallStatus) || "COMPLETED";
      return {
        provider: "demo",
        providerEventId:
          typeof record.eventId === "string"
            ? record.eventId
            : `${providerCallId}:${status}`,
        providerCallId,
        status,
        rawStatus,
        rawPayload: payload,
      };
    },
  };
}
