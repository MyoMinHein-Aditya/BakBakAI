import { beforeEach, describe, expect, it, vi } from "vitest";
import { OCCASIONS } from "@/modules/parties/occasions";
import { occasionArt } from "@/modules/parties/art";
import { renderOccasionPage, buildCatalog } from "@/modules/parties/render";
import { buildDemo, findSpokenLine, LANGUAGE_GREETINGS } from "@/modules/parties/script";
import { clearDemoVoiceCache, getDemoVoiceAudio } from "@/modules/parties/demo-voice.service";
import { SARVAM_SUPPORTED_LANGUAGES } from "@/modules/voice/tts-compatibility";
import type { SpeakFn } from "@/modules/voices/voice-preview.service";

const env = { SARVAM_API_KEY: "test-key", SARVAM_BASE_URL: "https://api.sarvam.ai" };
const line = { occasion: "birthday", scenario: "invite", language: "hi-IN", line: "open" };
const fakeSpeak = () =>
  vi.fn<SpeakFn>((_config, _rate, _text, onPcm) => {
    onPcm(Buffer.alloc(320), true);
    return { done: Promise.resolve(), cancel: () => undefined };
  });

describe("occasion pages", () => {
  it("covers the ten requested routes", () => {
    expect(OCCASIONS.map((o) => o.slug)).toEqual([
      "birthday", "wedding", "anniversary", "family-gathering", "house-party",
      "baby-shower", "engagement", "festivals", "graduation", "corporate",
    ]);
  });

  it.each(OCCASIONS.map((o) => [o.slug, o] as const))("%s renders with a complete demo", (slug, occasion) => {
    const html = renderOccasionPage(occasion);
    expect(html).toContain(`party-${slug}`);
    expect(html).toContain('id="voice-demo"');
    expect(occasionArt(slug, occasion.name)).toContain("<svg");

    for (const scenario of buildDemo(occasion).scenarios) {
      for (const [language, lines] of Object.entries(scenario.lines)) {
        for (const node of Object.values(scenario.nodes)) {
          for (const id of node.say) expect(lines[id]?.text, `${scenario.id}/${language}/${id}`).toBeTruthy();
          for (const choice of node.choices ?? []) {
            expect(lines[choice.line]?.text).toBeTruthy();
            expect(scenario.nodes[choice.next]).toBeDefined();
          }
          expect(Boolean(node.choices) !== Boolean(node.outcome)).toBe(true);
        }
      }
    }
  });

  it("only offers languages the voice engine supports", () => {
    expect(LANGUAGE_GREETINGS.map((g) => g.code).sort()).toEqual([...SARVAM_SUPPORTED_LANGUAGES].sort());
    expect(buildCatalog().occasions.filter((o) => o.demo)).toHaveLength(3);
  });
});

describe("public demo voice", () => {
  beforeEach(clearDemoVoiceCache);

  it("speaks only configured lines", () => {
    expect(findSpokenLine("birthday", "invite", "hi-IN", "open")?.voice).toBe("kavya_hi_conversational");
    expect(findSpokenLine("birthday", "invite", "ta-IN", "open")).toBeUndefined();
    expect(findSpokenLine("birthday", "invite", "hi-IN", "constructor")).toBeUndefined();
    expect(findSpokenLine("nope", "invite", "hi-IN", "open")).toBeUndefined();
    expect(findSpokenLine("languages", "greeting", "ta-IN", "hello")?.languageCode).toBe("ta-IN");
  });

  it("returns a WAV and synthesizes each line once", async () => {
    const speak = fakeSpeak();
    const first = await getDemoVoiceAudio(line, { env, speak });
    const second = await getDemoVoiceAudio(line, { env, speak });
    expect(first.subarray(0, 4).toString()).toBe("RIFF");
    expect(second).toBe(first);
    expect(speak).toHaveBeenCalledTimes(1);
  });

  it("rejects unknown lines and a missing key without calling Sarvam", async () => {
    const speak = fakeSpeak();
    await expect(getDemoVoiceAudio({ ...line, line: "x" }, { env, speak })).rejects.toMatchObject({ statusCode: 404 });
    await expect(
      getDemoVoiceAudio(line, { env: { ...env, SARVAM_API_KEY: undefined }, speak })
    ).rejects.toMatchObject({ statusCode: 503 });
    expect(speak).not.toHaveBeenCalled();
  });

  it("caps new syntheses per minute", async () => {
    const speak = fakeSpeak();
    const requests = OCCASIONS.flatMap((occasion) =>
      buildDemo(occasion).scenarios.flatMap((scenario) =>
        Object.keys(scenario.lines["hi-IN"]).map((id) => ({
          occasion: occasion.slug, scenario: scenario.id, language: "hi-IN", line: id,
        }))
      )
    );
    for (const request of requests.slice(0, 60)) await getDemoVoiceAudio(request, { env, speak, now: () => 1000 });
    await expect(getDemoVoiceAudio(requests[60]!, { env, speak, now: () => 1000 })).rejects.toMatchObject({ statusCode: 429 });
  }, 120_000);
});
