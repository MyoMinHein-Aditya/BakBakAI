import { describe, expect, it, vi } from "vitest";
import { toPublicEventAgentStatus } from "@/modules/event-agents";
import { createBolnaVoiceProvider } from "@/modules/voice-providers/bolna.adapter";
import {
  buildEventSystemPrompt,
  buildEventWelcomeMessage,
  resolveVerifiedBolnaVoice,
} from "@/modules/voice-providers/bolna-catalog";
import { resolveVoiceProviderConfig } from "@/modules/voice-providers/provider-config";
import { createDemoVoiceProvider } from "@/modules/voice-providers/demo.voice-provider";

describe("Bolna-First Event-Based AI Agent Provisioning", () => {
  it("allows Bolna config without a global BOLNA_AGENT_ID for per-event provisioning", () => {
    const cfg = resolveVoiceProviderConfig({
      VOICE_PROVIDER: "bolna",
      BOLNA_API_KEY: "test-key",
      BOLNA_BASE_URL: "https://api.bolna.ai",
      BOLNA_TELEPHONY_ENABLED: "false",
    });

    expect(cfg.provider).toBe("bolna");
    if (cfg.provider === "bolna") {
      expect(cfg.agentId).toBeUndefined();
      expect(cfg.telephonyEnabled).toBe(false);
    }
  });

  it("maps all 4 verified Sarvam-through-Bolna voice IDs and rejects unknown voices", () => {
    const chhavi = resolveVerifiedBolnaVoice("chhavi_hi_kids", "hi-IN");
    expect(chhavi.providerVoiceId).toBe("chhavi_hi_kids");
    expect(chhavi.providerModel).toBe("bulbul:v4-flash");
    expect(chhavi.category).toBe("Female / Kids");

    const kunal = resolveVerifiedBolnaVoice("kunal_hi_kids", "hi-IN");
    expect(kunal.providerVoiceId).toBe("kunal_hi_kids");
    expect(kunal.providerModel).toBe("bulbul:v4-flash");
    expect(kunal.category).toBe("Male / Kids");

    const ritu = resolveVerifiedBolnaVoice("ritu", "mr-IN");
    expect(ritu.providerVoiceId).toBe("ritu");
    expect(ritu.providerModel).toBe("bulbul:v3");
    expect(ritu.category).toBe("Female");

    const shubh = resolveVerifiedBolnaVoice("shubh_hi_ecomm", "hi-IN");
    expect(shubh.providerVoiceId).toBe("shubh_hi_ecomm");
    expect(shubh.providerModel).toBe("bulbul:v4-flash");
    expect(shubh.category).toBe("Male");

    expect(() => resolveVerifiedBolnaVoice("unknown_voice", "hi-IN")).toThrow(
      /Unsupported voice/i
    );
  });

  it("generates event-specific welcome messages and guarded system prompts", () => {
    const welcome = buildEventWelcomeMessage({
      eventTitle: "Priya Wedding",
      languageCode: "en-IN",
    });
    expect(welcome).toContain("Priya Wedding");
    expect(welcome.toLowerCase()).not.toContain("birthday");

    const prompt = buildEventSystemPrompt({
      eventTitle: "Priya Wedding",
      customerPrompt: "Invite close family members to the wedding reception.",
    });
    expect(prompt).toContain("Invite close family members to the wedding reception.");
    expect(prompt).toContain("Do not invent, assume, modify, or guess any event information.");
  });

  it("creates and updates a dedicated Bolna agent via v2 endpoints with verified Sarvam stack", async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ agent_id: "bolna-agent-rahul-1" }), { status: 200 })
      )
      .mockResolvedValueOnce(
        new Response(JSON.stringify({ status: "updated" }), { status: 200 })
      );

    const provider = createBolnaVoiceProvider(
      {
        provider: "bolna",
        apiKey: "test-key",
        baseUrl: "https://api.bolna.ai",
        telephonyEnabled: false,
        voiceMappings: { adult_male: "shubh" },
      },
      { fetchImpl: fetchMock as unknown as typeof fetch }
    );

    const created = await provider.createAgent!({
      eventId: "evt_rahul",
      agentName: "Rahul Birthday",
      prompt: "Invite guests to Rahul's birthday.",
      languageCode: "hi-IN",
      voicePack: "adult_male",
    });

    expect(created).toEqual({
      provider: "bolna",
      providerAgentId: "bolna-agent-rahul-1",
      agentName: "Rahul Birthday",
    });

    const createCall = fetchMock.mock.calls[0]!;
    expect(createCall[0]).toBe("https://api.bolna.ai/v2/agent");
    const sentBody = JSON.parse(createCall[1]!.body as string);
    expect(sentBody.agent_config.agent_name).toBe("Rahul Birthday");
    expect(sentBody.agent_config.tasks[0].tools_config.llm_agent.llm_config.model).toBe(
      "sarvam-105b-conversations"
    );
    expect(sentBody.agent_config.tasks[0].tools_config.synthesizer.provider_config.voice_id).toBe(
      "shubh_hi_ecomm"
    );
    expect(sentBody.agent_config.tasks[0].tools_config.synthesizer.provider_config.model).toBe(
      "bulbul:v4-flash"
    );
    expect(sentBody.agent_config.tasks[0].tools_config.transcriber.model).toBe("saaras:v4");
    expect(sentBody.agent_config.tasks[0].tools_config.input.provider).toBe("plivo");

    const updated = await provider.updateAgent!("bolna-agent-rahul-1", {
      eventId: "evt_rahul",
      agentName: "Rahul Birthday",
      prompt: "Updated birthday prompt.",
      languageCode: "hi-IN",
      voicePack: "adult_male",
    });
    expect(updated.providerAgentId).toBe("bolna-agent-rahul-1");
    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "https://api.bolna.ai/v2/agent/bolna-agent-rahul-1",
      expect.objectContaining({ method: "PUT" })
    );
  });

  it("fails closed in createCall when telephony is disabled or no agent is provisioned", async () => {
    const disabledProvider = createBolnaVoiceProvider({
      provider: "bolna",
      apiKey: "test-key",
      baseUrl: "https://api.bolna.ai",
      telephonyEnabled: false,
      voiceMappings: {},
    });

    await expect(
      disabledProvider.createCall({
        callJobId: "cj1",
        attemptNo: 1,
        idempotencyKey: "ik1",
        eventId: "ev1",
        guestId: "g1",
        providerAgentId: "agent-1",
        recipientPhoneE164: "+919876543210",
        guestName: "Rahul",
        promptTemplate: "Hi {guest_name}",
        variables: {},
        voicePack: "adult_male",
        languageCode: "hi-IN",
      })
    ).rejects.toThrow(/telephony is disabled/i);

    const noAgentProvider = createBolnaVoiceProvider({
      provider: "bolna",
      apiKey: "test-key",
      baseUrl: "https://api.bolna.ai",
      telephonyEnabled: true,
      voiceMappings: {},
    });

    await expect(
      noAgentProvider.createCall({
        callJobId: "cj1",
        attemptNo: 1,
        idempotencyKey: "ik1",
        eventId: "ev1",
        guestId: "g1",
        recipientPhoneE164: "+919876543210",
        guestName: "Rahul",
        promptTemplate: "Hi {guest_name}",
        variables: {},
        voicePack: "adult_male",
        languageCode: "hi-IN",
      })
    ).rejects.toThrow(/No provider agent is provisioned/i);
  });

  it("strips internal provider details in toPublicEventAgentStatus", () => {
    const pub = toPublicEventAgentStatus({
      status: "PROVISIONED",
      voicePack: "adult_female",
      languageCode: "hi-IN",
      agentName: "Priya Wedding",
      lastError: "old error should be hidden",
      provisionedAt: new Date("2026-12-23T09:00:00Z"),
    }) as unknown as Record<string, unknown>;

    expect(pub.ready).toBe(true);
    expect(pub.lastError).toBeNull();
    expect(pub.provider).toBeUndefined();
    expect(pub.providerAgentId).toBeUndefined();
  });

  it("supports deterministic per-event agents in demo provider", async () => {
    const demo = createDemoVoiceProvider();
    const res = await demo.createAgent!({
      eventId: "evt_123",
      agentName: "Annual Party",
      prompt: "Hello",
      languageCode: "en-IN",
      voicePack: "adult_male",
    });
    expect(res.provider).toBe("demo");
    expect(res.providerAgentId).toBe("demo-agent-evt_123");
  });
});
