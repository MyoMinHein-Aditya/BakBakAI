import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { describe, expect, it } from 'vitest';

type SpecificField = {
  key: string;
  label: string;
  type: string;
  required: boolean;
  placeholder: string;
  fullWidth?: boolean;
};

type EventTemplate = {
  id: string;
  title: string;
  blurb: string;
  voice: string;
  specificFields?: SpecificField[];
  script: string;
};

function loadEventTemplates(): EventTemplate[] {
  const appJsPath = path.resolve(process.cwd(), 'public/js/app.js');
  const source = fs.readFileSync(appJsPath, 'utf8');
  const match = source.match(/const EVENT_TEMPLATES = (\[[\s\S]*?\n  \]);/);
  if (!match?.[1]) {
    throw new Error('EVENT_TEMPLATES not found in public/js/app.js');
  }
  return vm.runInNewContext(match[1]) as EventTemplate[];
}

describe('EVENT_TEMPLATES in public/js/app.js', () => {
  const templates = loadEventTemplates();

  it('preserves all 10 existing templates in their original order', () => {
    const existingIds = [
      'kitty-party',
      'griha-pravesh',
      'family-get-together',
      'college-reunion',
      'school-reunion',
      'birthday_party',
      'wedding_ceremony',
      'engagement_ceremony',
      'wedding_anniversary',
      'baby_shower'
    ];

    expect(templates.slice(0, 10).map((t) => t.id)).toEqual(existingIds);
  });

  it('appends the 5 new event template cards with required fields and Hindi script placeholders', () => {
    const newIds = [
      'corporate_event',
      'product_launch',
      'seminar_conference',
      'festival_celebration',
      'election_campaign'
    ];

    expect(templates).toHaveLength(15);
    expect(templates.slice(10).map((t) => t.id)).toEqual(newIds);

    const newTemplates = templates.slice(10);
    const requiredPlaceholders = ['{{name}}', '{{host}}', '{{date}}', '{{time}}', '{{venue}}'];

    for (const tpl of newTemplates) {
      expect(tpl.title.trim().length).toBeGreaterThan(0);
      expect(tpl.blurb.trim().length).toBeGreaterThan(0);
      expect(tpl.voice).toBe('shubh_enhi_ads');

      expect(Array.isArray(tpl.specificFields)).toBe(true);
      expect(tpl.specificFields!.length).toBeGreaterThanOrEqual(3);
      for (const field of tpl.specificFields!) {
        expect(field.key.trim().length).toBeGreaterThan(0);
        expect(field.label.trim().length).toBeGreaterThan(0);
        expect(['text', 'number', 'textarea']).toContain(field.type);
        expect(typeof field.required).toBe('boolean');
        expect(field.placeholder.trim().length).toBeGreaterThan(0);
      }

      for (const placeholder of requiredPlaceholders) {
        expect(tpl.script).toContain(placeholder);
      }
    }
  });
});
