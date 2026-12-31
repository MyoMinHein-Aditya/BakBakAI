import { z } from "zod";

export const CALL_STATUS_VALUES = [
  "QUEUED",
  "INITIATED",
  "RINGING",
  "ANSWERED",
  "COMPLETED",
  "FAILED",
  "BUSY",
  "NO_ANSWER",
  "CANCELLED",
] as const;

export const startCampaignSchema = z
  .object({
    maxDemoGuests: z.coerce.number().int().min(1).max(5).default(5),
    guestIds: z.array(z.string().min(1)).max(5).optional(),
  })
  .default({});

export const listCallsQuerySchema = z.object({
  campaignId: z.string().min(1).optional(),
  eventId: z.string().min(1).optional(),
  status: z.enum(CALL_STATUS_VALUES).optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
