import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET as getCompatibilityRoute } from "@/app/api/v1/voices/compatibility/route";
import { ValidationError } from "@/lib/errors";
import { hangupExotelCall } from "@/modules/telephony/exotel.adapter";
import { SarvamTTSAdapter } from "@/modules/voice/providers/sarvam-tts.adapter";
import * as sarvamModule from "@/modules/voice/sarvam";
import {
  getCompatibilityMatrixSummary,
  listCompatibleVoices,
  REMOVED_UNSUPPORTED_MODELS,
  validateTtsCompatibility,
} from "@/modules/voice/tts-compatibility";
import { createVoiceService } from "@/modules/voices/voices.service";

describe("Strict Verified-Voices-Only Policy & Compatibility Registry", () => {
  it("exposes 8 verified voices (4 Male + 4 Female) on sarvam bulbul:v4-flash and removes bulbul:v2/v3", () => {
    const selectable = listCompatibleVoices({
      allowedVoicesCsv:
        "shubh_enhi_ads,aayan_hi_conversational,kabir_hi_conversational,rahul_hi_conversational,kavya_hi_conversational,simran_enhi_customer,ishita_enhi_companion,ritu_hi_customer",
    });
    expect(selectable).toHaveLength(8);
    expect(selectable.filter((v) => v.gender === "Male")).toHaveLength(4);
    expect(selectable.filter((v) => v.gender === "Female")).toHaveLength(4);
    expect(selectable.every((v) => v.provider === "sarvam" && v.modelId === "bulbul:v4-flash")).toBe(true);
    expect(selectable.every((v) => v.status === "COMPATIBLE")).toBe(true);

    const summary = getCompatibilityMatrixSummary();
    expect(summary.models).toHaveLength(1);
    expect(summary.models[0]?.modelId).toBe("bulbul:v4-flash");
    expect(REMOVED_UNSUPPORTED_MODELS.map((m) => m.modelId)).toEqual(["bulbul:v2", "bulbul:v3"]);
  });

  it("allows all 8 verified bulbul:v4-flash voices (COMPATIBLE)", () => {
    for (const voiceId of [
      "shubh_enhi_ads",
      "aayan_hi_conversational",
      "kabir_hi_conversational",
      "rahul_hi_conversational",
      "kavya_hi_conversational",
      "simran_enhi_customer",
      "ishita_enhi_companion",
      "ritu_hi_customer",
    ] as const) {
      const res = validateTtsCompatibility({
        provider: "sarvam",
        modelId: "bulbul:v4-flash",
        voiceId,
        languageCode: "hi-IN",
        outputFormat: "linear16",
        sampleRate: 16000,
        allowedVoicesCsv:
          "shubh_enhi_ads,aayan_hi_conversational,kabir_hi_conversational,rahul_hi_conversational,kavya_hi_conversational,simran_enhi_customer,ishita_enhi_companion,ritu_hi_customer",
      });
      expect(res).toMatchObject({ compatible: true, status: "COMPATIBLE" });
    }
  });

  it("blocks exact regression failure (priya + bulbul:v4-flash), legacy speakers, removed models, and unknown voices", () => {
    expect(
      validateTtsCompatibility({
        provider: "sarvam",
        modelId: "bulbul:v4-flash",
        voiceId: "priya",
        languageCode: "hi-IN",
      })
    ).toMatchObject({ compatible: false, status: "INCOMPATIBLE" });

    expect(
      validateTtsCompatibility({
        provider: "sarvam",
        modelId: "bulbul:v4-flash",
        voiceId: "unknown_voice_xyz",
      })
    ).toMatchObject({ compatible: false, status: "UNKNOWN" });

    expect(
      validateTtsCompatibility({
        provider: "sarvam",
        modelId: "bulbul:v2",
        voiceId: "shubh",
      })
    ).toMatchObject({ compatible: false, status: "INCOMPATIBLE" });

    expect(
      validateTtsCompatibility({
        provider: "sarvam",
        modelId: "bulbul:v3",
        voiceId: "priya",
      })
    ).toMatchObject({ compatible: false, status: "INCOMPATIBLE" });
  });

  it("rejects non-allowlisted speakerId in VoiceProfile service without silent replacement", async () => {
    const createMock = vi.fn();
    const service = createVoiceService({
      listAccessible: vi.fn(),
      findById: vi.fn(),
      create: createMock,
      updateById: vi.fn(),
      softDeleteById: vi.fn(),
    });

    await expect(
      service.createVoice(
        { userId: "u1", role: "host" },
        { name: "Priya", provider: "sarvam", providerVoiceId: "priya", languageCode: "hi-IN" }
      )
    ).rejects.toThrow(ValidationError);
    expect(createMock).not.toHaveBeenCalled();

    createMock.mockResolvedValue({ id: "vp-1", speakerId: "shubh_enhi_ads" });
    await service.createVoice(
      { userId: "u1", role: "host" },
      {
        name: "Shubh",
        provider: "sarvam",
        providerVoiceId: "shubh_enhi_ads",
        languageCode: "hi-IN",
      }
    );
    expect(createMock).toHaveBeenCalledWith(
      "u1",
      expect.objectContaining({ speakerId: "shubh_enhi_ads" })
    );
  });

  it("passes exact verified speakerId (shubh_enhi_ads) to mocked Sarvam speak() and blocks priya & unverified voices", async () => {
    const speakSpy = vi.spyOn(sarvamModule, "speak").mockReturnValue({
      done: Promise.resolve(),
      cancel: vi.fn(),
    });

    const adapter = new SarvamTTSAdapter({
      apiKey: "sk_test",
      baseUrl: "https://api.sarvam.ai",
      sttModel: "saaras:v4",
      ttsModel: "bulbul:v4-flash",
      ttsSpeaker: "shubh_enhi_ads",
      llmModel: "sarvam-105b-conversations",
    });

    await expect(
      adapter.synthesizeStream(
        { text: "Namaste", sampleRate: 16000, languageCode: "hi-IN", speaker: "priya" },
        vi.fn()
      ).done
    ).rejects.toThrow(/bulbul:v4-flash/i);
    await expect(
      adapter.synthesizeStream(
        { text: "Namaste", sampleRate: 16000, languageCode: "hi-IN", speaker: "unknown_unverified_voice" },
        vi.fn()
      ).done
    ).rejects.toThrow(/allowlist/i);
    expect(speakSpy).not.toHaveBeenCalled();

    await adapter.synthesizeStream(
      { text: "Namaste", sampleRate: 16000, languageCode: "hi-IN", speaker: "shubh_enhi_ads" },
      vi.fn()
    ).done;
    expect(speakSpy).toHaveBeenCalledWith(
      expect.objectContaining({ ttsModel: "bulbul:v4-flash" }),
      16000,
      "Namaste",
      expect.any(Function),
      expect.objectContaining({ speaker: "shubh_enhi_ads", languageCode: "hi-IN" })
    );
    speakSpy.mockRestore();
  });

  it("requires authentication on GET /api/v1/voices/compatibility", async () => {
    const res = await getCompatibilityRoute(
      new NextRequest("http://localhost:3000/api/v1/voices/compatibility"),
      { params: Promise.resolve({}) }
    );
    expect(res.status).toBe(401);
  });
});

describe("Exotel ActiveLegs Hangup Diagnostics", () => {
  it("trims Basic Auth credentials and reports actionable diagnostics on ActiveLegs HTTP 401", async () => {
    const fetchMock = vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
      const auth = (init?.headers as Record<string, string>)?.Authorization;
      expect(auth).toBe(`Basic ${Buffer.from("k1:t1").toString("base64")}`);
      return new Response("Unauthorized", { status: 401 });
    });

    const res = await hangupExotelCall(
      {
        accountSid: "acc_1",
        apiKey: " k1 ",
        apiToken: " t1\n",
        subdomain: "api.exotel.com",
        fetchFn: fetchMock as unknown as typeof fetch,
      },
      "CALL_SID_1"
    );

    expect(res.ok).toBe(false);
    expect(res.legsHungUp).toBe(0);
    expect(res.error).toContain("ActiveLegs HTTP 401");
  });
});
