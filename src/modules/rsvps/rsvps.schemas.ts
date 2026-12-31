import { z } from "zod";

export const RSVP_STATUS_VALUES = [
  "CONFIRMED",
  "DECLINED",
  "MAYBE",
  "CALLBACK_REQUESTED",
  "UNCLEAR",
  "PENDING",
] as const;

export const listRsvpsQuerySchema = z.object({
  eventId: z.string().min(1).optional(),
  status: z.enum(RSVP_STATUS_VALUES).optional(),
  needsManualReview: z
    .enum(["true", "false"])
    .transform((v) => v === "true")
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const updateRsvpSchema = z.object({
  status: z.enum(RSVP_STATUS_VALUES),
  partySize: z.coerce.number().int().min(0).max(50).nullable().optional(),
  headcount: z.coerce.number().int().min(0).max(50).nullable().optional(),
  notes: z.string().max(1000).nullable().optional(),
});
