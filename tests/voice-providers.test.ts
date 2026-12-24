import { describe, expect, it, vi } from "vitest";
import { ServiceUnavailableError, UnauthorizedError, ValidationError } from "@/shared/errors/errors";
import { createReportsService, type ReportsRepository } from "@/modules/reports";
import {
  createBolnaVoiceProvider,
  createVoiceProvider,
  interpolateScriptTemplate,
  mapBolnaStatusToCallStatus,
  resolveVoiceProviderConfig,
  type ResolvedBolnaConfig,
} from "@/modules/voice-providers";

const baseBolnaEnv = {
  VOICE_PROVIDER: "bolna",
  BOLNA_API_KEY: "test-bolna-key",
  BOLNA_AGENT_ID: "agent-uuid-123",
  BOLNA_BASE_URL: "https://api.bolna.ai",
  BOLNA_TELEPHONY_ENABLED: "true",
  BOLNA_WEBHOOK_SECRET: "bolna-webhook-secret",
  BOLNA_VOICE_ADULT_MALE: "voice-m-1",
  BOLNA_VOICE_ADULT_FEMALE: "voice-f-1",
};

describe("Voice Provider Architecture & Interpolation", () => {
  it("interpolates both {guest_name} and {{customer_name}} tokens safely", () => {
    const output = interpolateScriptTemplate(
      "Namaste {{customer_name}}! From {host_name} for {event_name} at {venue}.",
      {
        guestName: "Rahul Sharma",
        hostName: "Aditya",
        eventName: "Diwali Dinner",
        venue: "Taj Palace",
      }
    );
    expect(output).toBe("Namaste Rahul Sharma! From Aditya for Diwali Dinner at Taj Palace.");
    expect(output).not.toContain("{{");
    expect(output).not.toContain("}}");
  });

  it("defaults to demo provider when VOICE_PROVIDER is unset", () => {
    const provider = createVoiceProvider({});
    expect(provider.name).toBe("demo");
    expect(provider.capabilities.supportedVoicePacks).toHaveLength(5);
  });

  it("rejects unknown VOICE_PROVIDER loudly instead of falling back", () => {
    expect(() => resolveVoiceProviderConfig({ VOICE_PROVIDER: "unknown" })).toThrow(
      ValidationError
    );
  });

  it("fails closed when VOICE_PROVIDER=bolna is missing credentials or disabled", () => {
    expect(() =>
      resolveVoiceProviderConfig({ VOICE_PROVIDER: "bolna", BOLNA_TELEPHONY_ENABLED: "true" })
    ).toThrow(ServiceUnavailableError);

    const cfg = resolveVoiceProviderConfig({
      VOICE_PROVIDER: "bolna",
      BOLNA_API_KEY: "k",
      BOLNA_AGENT_ID: "a",
      BOLNA_TELEPHONY_ENABLED: "false",
    });
    expect(cfg.provider).toBe("bolna");
    if (cfg.provider === "bolna") {
      expect(cfg.telephonyEnabled).toBe(false);
    }
  });

  it("switches to Bolna adapter and sends personalized POST /call payload", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        message: "done",
        status: "queued",
        execution_id: "exec-123",
      }),
    });

    const config = resolveVoiceProviderConfig(baseBolnaEnv) as ResolvedBolnaConfig;
    const provider = createBolnaVoiceProvider(config, {
      fetchImpl: fetchMock as unknown as typeof fetch,
      nodeEnv: "production",
    });

    const res = await provider.createCall({
      callJobId: "job-1",
      attemptNo: 1,
      idempotencyKey: "bakbak:job-1:1",
      eventId: "ev-1",
      guestId: "guest-1",
      recipientPhoneE164: "+919876543210",
      guestName: "Rahul Sharma",
      promptTemplate: "Hi {{customer_name}}, welcome to {event_name}.",
      variables: { eventName: "Diwali Party", hostName: "Aditya" },
      voicePack: "adult_male",
      languageCode: "hi-IN",
    });

    expect(res).toEqual({
      provider: "bolna",
      providerCallId: "exec-123",
      status: "QUEUED",
      rawStatus: "queued",
      queued: true,
    });

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe("https://api.bolna.ai/call");
    const parsedBody = JSON.parse(String(init.body)) as {
      agent_id: string;
      recipient_phone_number: string;
      user_data: Record<string, string>;
      agent_data: { voice_id: string };
    };
    expect(parsedBody.agent_id).toBe("agent-uuid-123");
    expect(parsedBody.recipient_phone_number).toBe("+919876543210");
    expect(parsedBody.user_data.customer_name).toBe("Rahul Sharma");
    expect(parsedBody.user_data.rendered_prompt).toBe("Hi Rahul Sharma, welcome to Diwali Party.");
    expect(parsedBody.agent_data.voice_id).toBe("shubh_hi_ecomm");
  });

  it("rejects unmapped custom voice pack and unsupported LLM model without silent substitution", async () => {
    const config = resolveVoiceProviderConfig(baseBolnaEnv) as ResolvedBolnaConfig;
    const provider = createBolnaVoiceProvider(config, { nodeEnv: "test" });

    await expect(
      provider.createCall({
        callJobId: "job-1",
        attemptNo: 1,
        idempotencyKey: "k",
        eventId: "ev-1",
        guestId: "g-1",
        recipientPhoneE164: "+919876543210",
        guestName: "Asha",
        promptTemplate: "Hi {guest_name}",
        variables: {},
        voicePack: "custom",
        languageCode: "hi-IN",
      })
    ).rejects.toThrow(ValidationError);

    await expect(
      provider.createCall({
        callJobId: "job-1",
        attemptNo: 1,
        idempotencyKey: "k",
        eventId: "ev-1",
        guestId: "g-1",
        recipientPhoneE164: "+919876543210",
        guestName: "Asha",
        promptTemplate: "Hi {guest_name}",
        variables: {},
        voicePack: "adult_male",
        languageCode: "hi-IN",
        llmModel: "unsupported-model-xyz",
      })
    ).rejects.toThrow(ValidationError);
  });

  it("normalizes Bolna webhook payloads and fails closed in production without secret", async () => {
    expect(mapBolnaStatusToCallStatus("in-progress")).toBe("ANSWERED");
    expect(mapBolnaStatusToCallStatus("no-answer")).toBe("NO_ANSWER");
    expect(mapBolnaStatusToCallStatus("completed")).toBe("COMPLETED");

    const config = resolveVoiceProviderConfig(baseBolnaEnv) as ResolvedBolnaConfig;
    const provider = createBolnaVoiceProvider(config, { nodeEnv: "production" });

    await expect(
      provider.normalizeWebhook({ execution_id: "e1", status: "completed" }, {})
    ).rejects.toThrow(UnauthorizedError);

    const event = await provider.normalizeWebhook(
      {
        execution_id: "e1",
        status: "completed",
        conversation_duration: 24,
        transcript: "assistant: Hello\nuser: I will attend",
        telephony_data: { recording_url: "https://api.bolna.ai/recordings/call/e1" },
      },
      { "x-bolna-webhook-secret": "bolna-webhook-secret" }
    );
    expect(event.provider).toBe("bolna");
    expect(event.providerEventId).toBe("e1:completed");
    expect(event.status).toBe("COMPLETED");
    expect(event.durationSeconds).toBe(24);
    expect(event.transcript).toContain("I will attend");
  });

  it("selects Sarvam adapter honestly without faking live calls", async () => {
    expect(() =>
      resolveVoiceProviderConfig({ VOICE_PROVIDER: "sarvam", SARVAM_API_KEY: "k" })
    ).toThrow(ServiceUnavailableError);

    const provider = createVoiceProvider({
      VOICE_PROVIDER: "sarvam",
      SARVAM_API_KEY: "test-sarvam-key",
      SARVAM_TELEPHONY_ENABLED: "true",
      SARVAM_VOICE_ADULT_MALE: "sarvam-voice-1",
    });
    expect(provider.name).toBe("sarvam");
    await expect(
      provider.createCall({
        callJobId: "job-1",
        attemptNo: 1,
        idempotencyKey: "k",
        eventId: "ev-1",
        guestId: "g-1",
        recipientPhoneE164: "+919876543210",
        guestName: "Asha",
        promptTemplate: "Hi {guest_name}",
        variables: {},
        voicePack: "adult_male",
        languageCode: "hi-IN",
      })
    ).rejects.toThrow(ServiceUnavailableError);
  });

  it("passes optional eventId through getDashboardSummary for event isolation", async () => {
    const repo: ReportsRepository = {
      getDashboardSummary: vi.fn().mockResolvedValue({
        totalEvents: 1,
        totalGuests: 5,
        totalCampaigns: 1,
        totalCalls: 5,
        completedCalls: 4,
        failedCalls: 1,
        confirmedRsvps: 2,
        declinedRsvps: 1,
        pendingRsvps: 2,
      }),
    };
    const svc = createReportsService(repo);
    const res = await svc.getDashboardSummary({ userId: "u1", role: "host" }, "ev-42");
    expect(repo.getDashboardSummary).toHaveBeenCalledWith("u1", "ev-42");
    expect(res.totalGuests).toBe(5);
  });
});
