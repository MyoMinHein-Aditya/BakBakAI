import { z } from "zod";
import type { CreateEventInput, UpdateEventInput } from "@/modules/events/events.types";

export const SUPPORTED_SCRIPT_VARIABLES = [
  "guest_name",
  "host_name",
  "event_name",
  "event_date",
  "event_time",
  "venue",
] as const;

const SUPPORTED_SCRIPT_VAR_SET = new Set<string>(SUPPORTED_SCRIPT_VARIABLES);

export const MAX_INVITATION_SCRIPT_LENGTH = 2000;

/**
 * Validates that a guest-facing invitation script contains only supported `{variable}` tokens.
 * Rejects unknown placeholders loudly with an actionable field-level message.
 */
function findUnsupportedScriptVariable(script: string): string | null {
  const regex = /\{([^{}]+)\}/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(script)) !== null) {
    const token = match[1]?.trim();
    if (!token) continue;
    if (!SUPPORTED_SCRIPT_VAR_SET.has(token)) {
      return `{${token}}`;
    }
  }
  return null;
}

const scriptTemplateSchema = z
  .string()
  .trim()
  .min(1, "Invitation message is required.")
  .max(
    MAX_INVITATION_SCRIPT_LENGTH,
    `Invitation message exceeds the allowed length (max ${MAX_INVITATION_SCRIPT_LENGTH} characters).`
  )
  .superRefine((val, ctx) => {
    const bad = findUnsupportedScriptVariable(val);
    if (bad) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: `Unsupported variable: ${bad}. Use only: ${SUPPORTED_SCRIPT_VARIABLES.map((v) => `{${v}}`).join(", ")}.`,
      });
    }
  })
  .nullable()
  .optional();

export const eventStatusSchema = z.enum(["DRAFT", "ACTIVE", "COMPLETED", "ARCHIVED"]);

const baseCreateEventSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(200),
    eventType: z.string().trim().min(1).max(100).nullable().optional(),
    hostName: z.string().trim().max(160).nullable().optional(),
    contactNumber: z.string().trim().max(25).nullable().optional(),
    eventImageUrl: z.string().trim().max(2048).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    venue: z.string().trim().max(200).nullable().optional(),
    venueName: z.string().trim().max(200).nullable().optional(),
    venueAddress: z.string().trim().max(500).nullable().optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date().nullable().optional(),
    timezone: z.string().trim().min(1).max(100).default("Asia/Kolkata"),
    languageCode: z.string().trim().min(2).max(20).nullable().optional(),
    scriptTemplate: scriptTemplateSchema,
    whatsappTemplate: z.string().trim().max(4000).nullable().optional(),
    eventSpecificData: z.record(z.unknown()).nullable().optional(),
    status: eventStatusSchema.optional(),
    defaultVoiceProfileId: z.string().trim().min(1).nullable().optional(),
    voiceProfileId: z.string().trim().min(1).nullable().optional(),
  })
  .strict()
  .refine(
    (data) => !data.endsAt || data.endsAt.getTime() >= data.startsAt.getTime(),
    {
      message: "endsAt must be greater than or equal to startsAt",
      path: ["endsAt"],
    }
  );

export const createEventSchema = baseCreateEventSchema.transform(
  (data): CreateEventInput => ({
    title: data.title,
    ...(data.eventType !== undefined ? { eventType: data.eventType } : {}),
    ...(data.hostName !== undefined ? { hostName: data.hostName } : {}),
    ...(data.contactNumber !== undefined ? { contactNumber: data.contactNumber } : {}),
    ...(data.eventImageUrl !== undefined ? { eventImageUrl: data.eventImageUrl } : {}),
    ...(data.description !== undefined ? { description: data.description } : {}),
    ...(data.venue !== undefined
      ? { venue: data.venue }
      : data.venueName !== undefined
        ? { venue: data.venueName }
        : {}),
    ...(data.venueAddress !== undefined ? { venueAddress: data.venueAddress } : {}),
    startsAt: data.startsAt,
    ...(data.endsAt !== undefined ? { endsAt: data.endsAt } : {}),
    timezone: data.timezone,
    ...(data.languageCode !== undefined ? { languageCode: data.languageCode } : {}),
    ...(data.scriptTemplate !== undefined ? { scriptTemplate: data.scriptTemplate } : {}),
    ...(data.whatsappTemplate !== undefined ? { whatsappTemplate: data.whatsappTemplate } : {}),
    ...(data.eventSpecificData !== undefined ? { eventSpecificData: data.eventSpecificData } : {}),
    ...(data.status !== undefined ? { status: data.status } : {}),
    ...(data.defaultVoiceProfileId !== undefined
      ? { defaultVoiceProfileId: data.defaultVoiceProfileId }
      : data.voiceProfileId !== undefined
        ? { defaultVoiceProfileId: data.voiceProfileId }
        : {}),
  })
);

const baseUpdateEventSchema = z
  .object({
    title: z.string().trim().min(1).max(200).optional(),
    eventType: z.string().trim().min(1).max(100).nullable().optional(),
    hostName: z.string().trim().max(160).nullable().optional(),
    contactNumber: z.string().trim().max(25).nullable().optional(),
    eventImageUrl: z.string().trim().max(2048).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    venue: z.string().trim().max(200).nullable().optional(),
    venueName: z.string().trim().max(200).nullable().optional(),
    venueAddress: z.string().trim().max(500).nullable().optional(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().nullable().optional(),
    timezone: z.string().trim().min(1).max(100).optional(),
    languageCode: z.string().trim().min(2).max(20).nullable().optional(),
    scriptTemplate: scriptTemplateSchema,
    whatsappTemplate: z.string().trim().max(4000).nullable().optional(),
    eventSpecificData: z.record(z.unknown()).nullable().optional(),
    status: eventStatusSchema.optional(),
    defaultVoiceProfileId: z.string().trim().min(1).nullable().optional(),
    voiceProfileId: z.string().trim().min(1).nullable().optional(),
  })
  .strict()
  .refine(
    (data) =>
      !data.startsAt || !data.endsAt || data.endsAt.getTime() >= data.startsAt.getTime(),
    {
      message: "endsAt must be greater than or equal to startsAt",
      path: ["endsAt"],
    }
  );

export const updateEventSchema = baseUpdateEventSchema.transform(
  (data): UpdateEventInput => ({
    ...(data.title !== undefined ? { title: data.title } : {}),
    ...(data.eventType !== undefined ? { eventType: data.eventType } : {}),
    ...(data.hostName !== undefined ? { hostName: data.hostName } : {}),
    ...(data.contactNumber !== undefined ? { contactNumber: data.contactNumber } : {}),
    ...(data.eventImageUrl !== undefined ? { eventImageUrl: data.eventImageUrl } : {}),
    ...(data.description !== undefined ? { description: data.description } : {}),
    ...(data.venue !== undefined
      ? { venue: data.venue }
      : data.venueName !== undefined
        ? { venue: data.venueName }
        : {}),
    ...(data.venueAddress !== undefined ? { venueAddress: data.venueAddress } : {}),
    ...(data.startsAt !== undefined ? { startsAt: data.startsAt } : {}),
    ...(data.endsAt !== undefined ? { endsAt: data.endsAt } : {}),
    ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
    ...(data.languageCode !== undefined ? { languageCode: data.languageCode } : {}),
    ...(data.scriptTemplate !== undefined ? { scriptTemplate: data.scriptTemplate } : {}),
    ...(data.whatsappTemplate !== undefined ? { whatsappTemplate: data.whatsappTemplate } : {}),
    ...(data.eventSpecificData !== undefined ? { eventSpecificData: data.eventSpecificData } : {}),
    ...(data.status !== undefined ? { status: data.status } : {}),
    ...(data.defaultVoiceProfileId !== undefined
      ? { defaultVoiceProfileId: data.defaultVoiceProfileId }
      : data.voiceProfileId !== undefined
        ? { defaultVoiceProfileId: data.voiceProfileId }
        : {}),
  })
);

export const listEventsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  status: eventStatusSchema.optional(),
  search: z.string().trim().min(1).max(200).optional(),
});
