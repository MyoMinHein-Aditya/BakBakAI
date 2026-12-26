import { z } from "zod";
import type { CreateEventInput, UpdateEventInput } from "@/modules/events/events.types";

export const eventStatusSchema = z.enum(["DRAFT", "ACTIVE", "COMPLETED", "ARCHIVED"]);

const baseCreateEventSchema = z
  .object({
    title: z.string().trim().min(1, "Title is required").max(200),
    eventType: z.string().trim().min(1).max(100).nullable().optional(),
    description: z.string().trim().max(2000).nullable().optional(),
    organizerName: z.string().trim().max(200).nullable().optional(),
    venue: z.string().trim().max(200).nullable().optional(),
    venueName: z.string().trim().max(200).nullable().optional(),
    venueAddress: z.string().trim().max(500).nullable().optional(),
    dressCode: z.string().trim().max(200).nullable().optional(),
    eventTheme: z.string().trim().max(200).nullable().optional(),
    additionalEventDetails: z.string().trim().max(2000).nullable().optional(),
    agentGender: z.string().trim().max(20).nullable().optional(),
    startsAt: z.coerce.date(),
    endsAt: z.coerce.date().nullable().optional(),
    timezone: z.string().trim().min(1).max(100).default("Asia/Kolkata"),
    languageCode: z.string().trim().min(2).max(20).nullable().optional(),
    scriptTemplate: z.string().trim().min(1).max(5000).nullable().optional(),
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
    ...(data.description !== undefined ? { description: data.description } : {}),
    ...(data.organizerName !== undefined ? { organizerName: data.organizerName } : {}),
    ...(data.venue !== undefined
      ? { venue: data.venue }
      : data.venueName !== undefined
        ? { venue: data.venueName }
        : {}),
    ...(data.venueAddress !== undefined ? { venueAddress: data.venueAddress } : {}),
    ...(data.dressCode !== undefined ? { dressCode: data.dressCode } : {}),
    ...(data.eventTheme !== undefined ? { eventTheme: data.eventTheme } : {}),
    ...(data.additionalEventDetails !== undefined ? { additionalEventDetails: data.additionalEventDetails } : {}),
    ...(data.agentGender !== undefined ? { agentGender: data.agentGender } : {}),
    startsAt: data.startsAt,
    ...(data.endsAt !== undefined ? { endsAt: data.endsAt } : {}),
    timezone: data.timezone,
    ...(data.languageCode !== undefined ? { languageCode: data.languageCode } : {}),
    ...(data.scriptTemplate !== undefined ? { scriptTemplate: data.scriptTemplate } : {}),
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
    description: z.string().trim().max(2000).nullable().optional(),
    organizerName: z.string().trim().max(200).nullable().optional(),
    venue: z.string().trim().max(200).nullable().optional(),
    venueName: z.string().trim().max(200).nullable().optional(),
    venueAddress: z.string().trim().max(500).nullable().optional(),
    dressCode: z.string().trim().max(200).nullable().optional(),
    eventTheme: z.string().trim().max(200).nullable().optional(),
    additionalEventDetails: z.string().trim().max(2000).nullable().optional(),
    agentGender: z.string().trim().max(20).nullable().optional(),
    startsAt: z.coerce.date().optional(),
    endsAt: z.coerce.date().nullable().optional(),
    timezone: z.string().trim().min(1).max(100).optional(),
    languageCode: z.string().trim().min(2).max(20).nullable().optional(),
    scriptTemplate: z.string().trim().min(1).max(5000).nullable().optional(),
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
    ...(data.description !== undefined ? { description: data.description } : {}),
    ...(data.organizerName !== undefined ? { organizerName: data.organizerName } : {}),
    ...(data.venue !== undefined
      ? { venue: data.venue }
      : data.venueName !== undefined
        ? { venue: data.venueName }
        : {}),
    ...(data.venueAddress !== undefined ? { venueAddress: data.venueAddress } : {}),
    ...(data.dressCode !== undefined ? { dressCode: data.dressCode } : {}),
    ...(data.eventTheme !== undefined ? { eventTheme: data.eventTheme } : {}),
    ...(data.additionalEventDetails !== undefined ? { additionalEventDetails: data.additionalEventDetails } : {}),
    ...(data.agentGender !== undefined ? { agentGender: data.agentGender } : {}),
    ...(data.startsAt !== undefined ? { startsAt: data.startsAt } : {}),
    ...(data.endsAt !== undefined ? { endsAt: data.endsAt } : {}),
    ...(data.timezone !== undefined ? { timezone: data.timezone } : {}),
    ...(data.languageCode !== undefined ? { languageCode: data.languageCode } : {}),
    ...(data.scriptTemplate !== undefined ? { scriptTemplate: data.scriptTemplate } : {}),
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
