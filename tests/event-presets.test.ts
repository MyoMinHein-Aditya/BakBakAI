import { readFileSync } from "node:fs";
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
  const { templates } = loadFrontendPresetConfig();

  it("includes the original presets and the 5 added ones, each once", () => {
    const ids = templates.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids).toEqual(
      expect.arrayContaining([
        "kitty-party",
        "college-reunion",
        "corporate_event",
        "product_launch",
        "seminar_conference",
        "festival_celebration",
        "election_campaign",
      ])
    );
  });

  it("gives every preset a unique id, non-empty copy and the required placeholders", () => {
    const seenIds = new Set<string>();

    for (const preset of templates) {
      expect(seenIds.has(preset.id)).toBe(false);
      seenIds.add(preset.id);

      expect(preset.title.trim().length).toBeGreaterThan(0);
      expect(preset.blurb.trim().length).toBeGreaterThan(0);
      expect(preset.script).toContain("{{name}}");
      expect(preset.script).toContain("{{host}}");
      expect(preset.script).toContain("{{date}}");
      expect(preset.script).toContain("{{time}}");
      expect(preset.script).toContain("{{venue}}");
    }
  });

  it("includes an explicit automated AI assistant disclosure in the election campaign script", () => {
    const election = templates.find((t) => t.id === "election_campaign");
    expect(election).toBeDefined();
    expect(election!.script).toContain("स्वचालित एआई असिस्टेंट");
    expect(election!.script).toContain("{{host}}");
  });
});
