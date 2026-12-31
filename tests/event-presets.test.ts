import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import vm from "node:vm";
import { describe, expect, it } from "vitest";

interface EventTemplate {
  id: string;
  title: string;
  blurb: string;
  voice: string;
  script: string;
}

function loadFrontendPresetConfig(): {
  speakers: string[];
  templates: EventTemplate[];
} {
  const appJsPath = path.resolve(process.cwd(), "public/js/app.js");
  const source = readFileSync(appJsPath, "utf8");

  const speakersMatch = source.match(/const SARVAM_SPEAKER_NAMES = (\[[\s\S]*?\]);/);
  const templatesMatch = source.match(/const EVENT_TEMPLATES = (\[[\s\S]*?\n  \]);/);

  if (!speakersMatch?.[1] || !templatesMatch?.[1]) {
    throw new Error("Could not locate SARVAM_SPEAKER_NAMES or EVENT_TEMPLATES in public/js/app.js");
  }

  const speakers = vm.runInNewContext(`(${speakersMatch[1]})`) as string[];
  const templates = vm.runInNewContext(`(${templatesMatch[1]})`) as EventTemplate[];

  return { speakers, templates };
}

describe("ready-made event presets", () => {
  const { speakers, templates } = loadFrontendPresetConfig();

  it("includes all 5 original presets and the 5 new presets", () => {
    expect(templates.map((t) => t.id)).toEqual([
      "kitty-party",
      "griha-pravesh",
      "family-get-together",
      "college-reunion",
      "school-reunion",
      "corporate-event",
      "product-launch",
      "seminar-conference",
      "festival-celebration",
      "election-campaign",
    ]);
  });

  it("gives every preset a unique id, non-empty copy, Bolna-verified voice, and sample audio file", () => {
    const speakerSet = new Set(speakers);
    const verifiedBolnaVoices = new Set(["priya", "amit", "ritu", "rahul", "kavya"]);
    const seenIds = new Set<string>();

    for (const preset of templates) {
      expect(seenIds.has(preset.id)).toBe(false);
      seenIds.add(preset.id);

      expect(preset.title.trim().length).toBeGreaterThan(0);
      expect(preset.blurb.trim().length).toBeGreaterThan(0);
      expect(speakerSet.has(preset.voice)).toBe(true);
      expect(verifiedBolnaVoices.has(preset.voice)).toBe(true);

      const samplePath = path.resolve(process.cwd(), "public/assets/voices", `${preset.voice}.mp4`);
      expect(existsSync(samplePath)).toBe(true);

      expect(preset.script).toContain("{{name}}");
      expect(preset.script).toContain("{{host}}");
      expect(preset.script).toContain("{{date}}");
      expect(preset.script).toContain("{{time}}");
      expect(preset.script).toContain("{{venue}}");
    }
  });

  it("includes an explicit automated AI assistant disclosure in the election campaign script", () => {
    const election = templates.find((t) => t.id === "election-campaign");
    expect(election).toBeDefined();
    expect(election!.script).toContain("स्वचालित एआई असिस्टेंट");
    expect(election!.script).toContain("{{host}}");
  });
});
