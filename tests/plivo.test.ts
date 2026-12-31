import { createHmac } from "node:crypto";
import { describe, expect, it, vi } from "vitest";
import {
  buildPlivoAnswerXml,
  createPlivoTelephonyAdapter,
  hangupPlivoCall,
  verifyPlivoSignatureV3,
} from "@/modules/telephony/plivo.adapter";
import { parsePlivoHangupWebhook } from "@/modules/webhooks/plivo.webhook";
import { POST as plivoAnswerPost } from "@/app/api/voice/plivo/answer/route";

vi.mock("@/config/env", () => ({
  getServerEnv: () => ({
    PLIVO_AUTH_TOKEN: "test-auth-token",
    VOICE_BRIDGE_PUBLIC_URL: "https://bridge.example.com",
    NEXT_PUBLIC_APP_URL: "https://bakbak.example.com",
  }),
}));

const config = {
  authId: "MAXXXXXXXXXXXXXXXXXX",
  authToken: "test-auth-token",
  fromNumber: "+910000000000",
  answerUrl: "https://bakbak.example.com/api/voice/plivo/answer",
  hangupUrl: "https://bakbak.example.com/api/v1/webhooks/plivo/hangup",
  timeLimitSeconds: 90,
};

const spec = {
  callJobId: "job_1",
  attemptNo: 1,
  idempotencyKey: "idem_1",
  toPhoneE164: "+919999999999",
  guestName: "Asha",
  scriptTemplate: null,
  languageCode: "hi-IN",
  mode: "LIVE_PROVIDER" as const,
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("plivo adapter", () => {
  it("places the call with basic auth and the answer and hangup URLs", async () => {
    const fetchFn = vi.fn(async () => jsonResponse({ message: "call fired", request_uuid: "req-1" }, 201));
    const adapter = createPlivoTelephonyAdapter({ ...config, fetchFn: fetchFn as unknown as typeof fetch });

    const result = await adapter.initiateCall(spec);

    expect(result).toMatchObject({ provider: "plivo", providerCallSid: "req-1", status: "INITIATED" });
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.plivo.com/v1/Account/${config.authId}/Call/`);
    expect((init.headers as Record<string, string>).Authorization).toBe(
      `Basic ${Buffer.from(`${config.authId}:${config.authToken}`).toString("base64")}`
    );
    const body = JSON.parse(init.body as string);
    expect(body).toMatchObject({
      from: "+910000000000",
      to: "+919999999999",
      answer_url: config.answerUrl,
      hangup_url: config.hangupUrl,
      time_limit: 90,
    });
  });

  it("reports a rejected request as FAILED with the provider message", async () => {
    const adapter = createPlivoTelephonyAdapter({
      ...config,
      fetchFn: (async () => jsonResponse({ error: "from parameter is invalid" }, 400)) as unknown as typeof fetch,
    });
    const result = await adapter.initiateCall(spec);
    expect(result.status).toBe("FAILED");
    expect(result.errorCode).toBe("PLIVO_HTTP_400");
    expect(result.errorMessage).toBe("from parameter is invalid");
  });

  it("does not retry a timed-out request", async () => {
    const fetchFn = vi.fn(async () => {
      throw Object.assign(new Error("timeout"), { name: "TimeoutError" });
    });
    const adapter = createPlivoTelephonyAdapter({ ...config, fetchFn: fetchFn as unknown as typeof fetch });
    const result = await adapter.initiateCall(spec);
    expect(result.errorCode).toBe("PLIVO_TIMEOUT");
    expect(fetchFn).toHaveBeenCalledTimes(1);
  });

  it("hangs up by call uuid and accepts 204", async () => {
    const fetchFn = vi.fn(async () => new Response(null, { status: 204 }));
    const result = await hangupPlivoCall(
      { authId: config.authId, authToken: config.authToken, fetchFn: fetchFn as unknown as typeof fetch },
      "call-1"
    );
    expect(result.ok).toBe(true);
    const [url, init] = fetchFn.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe(`https://api.plivo.com/v1/Account/${config.authId}/Call/call-1/`);
    expect(init.method).toBe("DELETE");
  });
});

describe("plivo signature (V3)", () => {
  const signedUrl = "https://bakbak.example.com/api/v1/webhooks/plivo/hangup";
  const params = { RequestUUID: "req-1", CallUUID: "call-1", Event: "Hangup" };
  const nonce = "nonce-123";
  const signature = createHmac("sha256", config.authToken)
    .update(`${signedUrl}?CallUUIDcall-1EventHangupRequestUUIDreq-1.${nonce}`, "utf8")
    .digest("base64");

  it("accepts a correct signature", () => {
    expect(
      verifyPlivoSignatureV3({ signedUrl, nonce, signatureHeader: signature, params, authToken: config.authToken })
    ).toBe(true);
  });

  it("accepts when one of several comma-separated signatures matches", () => {
    expect(
      verifyPlivoSignatureV3({
        signedUrl,
        nonce,
        signatureHeader: `bogus,${signature}`,
        params,
        authToken: config.authToken,
      })
    ).toBe(true);
  });

  it("rejects a wrong token, a changed body, or a missing nonce", () => {
    expect(
      verifyPlivoSignatureV3({ signedUrl, nonce, signatureHeader: signature, params, authToken: "other" })
    ).toBe(false);
    expect(
      verifyPlivoSignatureV3({
        signedUrl,
        nonce,
        signatureHeader: signature,
        params: { ...params, RequestUUID: "req-2" },
        authToken: config.authToken,
      })
    ).toBe(false);
    expect(
      verifyPlivoSignatureV3({ signedUrl, nonce: null, signatureHeader: signature, params, authToken: config.authToken })
    ).toBe(false);
  });
});

describe("plivo answer XML", () => {
  it("opens a bidirectional stream and escapes the URL", () => {
    const xml = buildPlivoAnswerXml("wss://bakbak.example.com/api/voice/plivo/media?a=1&b=2");
    expect(xml).toContain('<Stream bidirectional="true" keepCallAlive="true" contentType="audio/x-l16;rate=16000">');
    expect(xml).toContain("?a=1&amp;b=2");
    expect(xml.startsWith('<?xml version="1.0" encoding="UTF-8"?><Response>')).toBe(true);
  });
});

describe("plivo hangup webhook", () => {
  const base = {
    RequestUUID: "req-1",
    CallUUID: "call-1",
    Event: "Hangup",
    CallStatus: "completed",
    From: "+910000000000",
    To: "+919999999999",
    Direction: "outbound",
  };

  it("completes an answered call with its duration, keyed by the request uuid", () => {
    const parsed = parsePlivoHangupWebhook({
      ...base,
      AnswerTime: "2026-12-29 10:00:05",
      EndTime: "2026-12-29 10:01:05",
    });
    expect(parsed).toMatchObject({
      provider: "plivo",
      providerCallSid: "req-1",
      providerEventId: "call-1:Hangup",
      status: "COMPLETED",
      durationSeconds: 60,
    });
  });

  it("marks an unanswered call NO_ANSWER with no duration", () => {
    const parsed = parsePlivoHangupWebhook({ ...base, EndTime: "2026-12-29 10:00:30" });
    expect(parsed.status).toBe("NO_ANSWER");
    expect(parsed.durationSeconds).toBeNull();
  });

  it("rejects a payload without call ids", () => {
    expect(() => parsePlivoHangupWebhook({ Event: "Hangup" })).toThrow();
  });
});

describe("plivo answer route", () => {
  it("accepts RequestUUID from POST form body", async () => {
    const req = new Request("https://bakbak.example.com/api/voice/plivo/answer", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "RequestUUID=req-12345678&CallUUID=call-12345678",
    });
    const res = await plivoAnswerPost(req);
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain("request_uuid=req-12345678&amp;sig=");
  });

  it("accepts ALegRequestUUID when RequestUUID is absent on outbound answer callbacks", async () => {
    const req = new Request("https://bakbak.example.com/api/voice/plivo/answer", {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: "ALegRequestUUID=aleg-12345678&CallUUID=call-12345678",
    });
    const res = await plivoAnswerPost(req);
    expect(res.status).toBe(200);
    const xml = await res.text();
    expect(xml).toContain("request_uuid=aleg-12345678&amp;sig=");
  });
});
