import { describe, expect, it, vi } from "vitest";
import { createBolnaTelephonyAdapter } from "@/modules/telephony/bolna.adapter";
import {
  BolnaApiError,
  buildAgentConfig,
  createBolnaAgentClient,
  toBolnaLanguage,
} from "@/modules/telephony/bolna.agent";
import { bolnaWebhookUrl, createTelephonyAdapter } from "@/modules/telephony/factory";
import { parseBolnaExecution } from "@/modules/webhooks/webhooks.schemas";
import { verifyBolnaWebhookSecret } from "@/modules/webhooks";

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}

const baseEnv = {
  VOICE_PROVIDER: "bolna" as const,
  BOLNA_API_KEY: "test-key",
  BOLNA_BASE_URL: "https://api.bolna.ai",
  BOLNA_AGENT_ID: undefined,
  BOLNA_FROM_NUMBER: undefined,
  BOLNA_TELEPHONY_ENABLED: true,
  BOLNA_LLM_MODEL: "gpt-5.4-mini",
  BOLNA_TELEPHONY_PROVIDER: "plivo" as const,
  BOLNA_WEBHOOK_SECRET: "s3cret",
  NEXT_PUBLIC_APP_URL: "https://bakbak.example.com",
};

describe("bolna agent sync", () => {
  const spec = {
    name: "BakBak - Sangeet",
    scriptTemplate: "Namaste {{guest_name}}",
    languageCode: "hi-IN",
    speakerId: "Shubh",
  };

  it("sends the chosen voice, language and script in the agent config", () => {
    const body = buildAgentConfig(
      { apiKey: "k", llmModel: "gpt-5.4-mini", telephonyProvider: "plivo", webhookUrl: "https://x/hook" },
      spec
    );
    const tools = body.agent_config.tasks[0]!.tools_config;
    expect(tools.synthesizer.provider_config.voice_id).toBe("shubh");
    expect(tools.synthesizer.provider_config.language).toBe("hi");
    expect(tools.transcriber.language).toBe("hi");
    expect(body.agent_config.webhook_url).toBe("https://x/hook");
    expect(body.agent_prompts.task_1.system_prompt).toContain("{{invitation_script}}");
    expect(body.agent_prompts.task_1.system_prompt).toContain("theek hai");
    expect(body.agent_config.tasks[0]!.task_config.hangup_after_LLMCall).toBe(true);
  });

  it("maps hi-IN to hi", () => {
    expect(toBolnaLanguage("mr-IN")).toBe("mr");
    expect(toBolnaLanguage(null)).toBe("hi");
  });

  it("creates the agent once and updates it afterwards", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ agent_id: "ag_1", state: "created" }, 201));
    const client = createBolnaAgentClient({
      apiKey: "k",
      llmModel: "m",
      telephonyProvider: "plivo",
      fetchFn: fetchFn as unknown as typeof fetch,
    });

    expect(await client.upsertAgent(spec)).toBe("ag_1");
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.bolna.ai/v2/agent");
    expect(init.method).toBe("POST");
    expect((init.headers as Record<string, string>).Authorization).toBe("Bearer k");

    await client.upsertAgent({ ...spec, existingAgentId: "ag_1" });
    const [url2, init2] = fetchFn.mock.calls[1] as unknown as [string, RequestInit];
    expect(url2).toBe("https://api.bolna.ai/v2/agent/ag_1");
    expect(init2.method).toBe("PUT");
  });

  it("surfaces Bolna errors", async () => {
    const client = createBolnaAgentClient({
      apiKey: "k",
      llmModel: "m",
      telephonyProvider: "plivo",
      fetchFn: (async () => jsonResponse({ message: "bad key" }, 401)) as unknown as typeof fetch,
    });
    await expect(client.upsertAgent(spec)).rejects.toBeInstanceOf(BolnaApiError);
  });
});

describe("bolna call adapter", () => {
  const input = {
    callJobId: "job1",
    attemptNo: 1,
    guestName: "Ravi",
    toPhoneE164: "+919800000000",
    scriptTemplate: "Hello",
    languageCode: "hi-IN",
    mode: "LIVE_PROVIDER" as const,
    agentId: "ag_1",
  };

  it("places the call and reports INITIATED with the execution id", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ message: "done", status: "queued", execution_id: "ex_1" }));
    const adapter = createBolnaTelephonyAdapter({ apiKey: "k", fetchFn: fetchFn as unknown as typeof fetch });
    const result = await adapter.initiateCall(input as never);
    expect(result.status).toBe("INITIATED");
    expect(result.providerCallSid).toBe("ex_1");
    const [, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(init.body as string);
    expect(body.agent_id).toBe("ag_1");
    expect(body.recipient_phone_number).toBe("+919800000000");
  });

  it("fails without an agent", async () => {
    const adapter = createBolnaTelephonyAdapter({ apiKey: "k", fetchFn: vi.fn() as unknown as typeof fetch });
    const result = await adapter.initiateCall({ ...input, agentId: undefined } as never);
    expect(result.status).toBe("FAILED");
  });
});

describe("provider factory", () => {
  it("refuses live calls until they are switched on", () => {
    expect(() => createTelephonyAdapter({ ...baseEnv, BOLNA_TELEPHONY_ENABLED: false })).toThrow();
    expect(() => createTelephonyAdapter({ ...baseEnv, BOLNA_API_KEY: undefined })).toThrow();
  });

  it("uses the demo by default and bolna when configured", () => {
    expect(createTelephonyAdapter({ ...baseEnv, VOICE_PROVIDER: "demo" }).provider).not.toBe("bolna");
    expect(createTelephonyAdapter(baseEnv).provider).toBe("bolna");
  });

  it("only gives Bolna a webhook URL when the app is public", () => {
    expect(bolnaWebhookUrl(baseEnv)).toBe("https://bakbak.example.com/api/v1/webhooks/bolna?token=s3cret");
    expect(bolnaWebhookUrl({ ...baseEnv, NEXT_PUBLIC_APP_URL: "http://localhost:3000" })).toBeUndefined();
  });
});

describe("bolna webhook", () => {
  it("maps execution statuses and ids", () => {
    const done = parseBolnaExecution({
      id: "ex_1",
      status: "completed",
      conversation_duration: 41.6,
      transcript: " hello ",
    });
    expect(done.status).toBe("COMPLETED");
    expect(done.providerCallSid).toBe("ex_1");
    expect(done.providerEventId).toBe("ex_1:completed");
    expect(done.durationSeconds).toBe(42);
    expect(done.transcript).toBe("hello");

    expect(parseBolnaExecution({ id: "e", status: "no-answer" }).status).toBe("NO_ANSWER");
    expect(parseBolnaExecution({ id: "e", status: "busy" }).status).toBe("BUSY");
    expect(parseBolnaExecution({ id: "e", status: "balance-low" }).status).toBe("FAILED");
    expect(parseBolnaExecution({ id: "e", status: "ringing" }).status).toBe("RINGING");
  });

  it("rejects unknown statuses", () => {
    expect(() => parseBolnaExecution({ id: "e", status: "weird" })).toThrow();
  });

  it("checks the shared secret", () => {
    const none = new Headers();
    expect(() => verifyBolnaWebhookSecret(none, null, "s3cret", "production")).toThrow();
    expect(() => verifyBolnaWebhookSecret(none, "wrong", "s3cret", "production")).toThrow();
    expect(() => verifyBolnaWebhookSecret(none, "s3cret", "s3cret", "production")).not.toThrow();
    expect(() =>
      verifyBolnaWebhookSecret(new Headers({ "x-webhook-secret": "s3cret" }), null, "s3cret", "production")
    ).not.toThrow();
    expect(() => verifyBolnaWebhookSecret(none, null, undefined, "production")).toThrow();
    expect(() => verifyBolnaWebhookSecret(none, null, undefined, "development")).not.toThrow();
  });
});

describe("bolna extraction", () => {
  const extracted = (answer: string, count: string | null, confidence = 0.9) => ({
    RSVP: {
      Attending: { objective: answer, confidence, status: "completed" },
      Guest_Count: { subjective: count, status: "completed" },
    },
  });

  const talk = "assistant: hi\nuser: ok\nassistant: will you come?\nuser: yes";

  it("ignores an answer when the guest hung up after saying hello", () => {
    const early = parseBolnaExecution({
      id: "e",
      status: "completed",
      transcript: "assistant: hi\nuser: ok",
      extracted_data: extracted("Yes", "1"),
    });
    expect(early.rsvp).toBeNull();
  });

  it("reads who is coming and how many", () => {
    const done = parseBolnaExecution({ id: "e", status: "completed", transcript: talk, extracted_data: extracted("Yes", "4") });
    expect(done.rsvp).toEqual({ status: "CONFIRMED", headcount: 4, confidence: 0.9 });
    expect(done.providerEventId).toBe("e:completed:rsvp");
  });

  it("maps no, maybe and callback, and zero headcount for no", () => {
    const rsvp = (a: string, c: string | null) =>
      parseBolnaExecution({ id: "e", status: "completed", transcript: talk, extracted_data: extracted(a, c) }).rsvp;
    expect(rsvp("No", "3")).toMatchObject({ status: "DECLINED", headcount: 0 });
    expect(rsvp("Maybe", null)).toMatchObject({ status: "MAYBE", headcount: null });
    expect(rsvp("Callback", null)?.status).toBe("CALLBACK_REQUESTED");
  });

  it("stays empty until Bolna has extracted", () => {
    expect(parseBolnaExecution({ id: "e", status: "completed" }).rsvp).toBeNull();
    expect(parseBolnaExecution({ id: "e", status: "completed", extracted_data: {} }).rsvp).toBeNull();
  });
});
