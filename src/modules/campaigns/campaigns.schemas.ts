import { CampaignStatus } from "@prisma/client";
import { z } from "zod";

export const listCampaignsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  eventId: z.string().trim().min(1).optional(),
  status: z.nativeEnum(CampaignStatus).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const createCampaignSchema = z.object({
  eventId: z.string().trim().min(1, "eventId is required"),
  voiceProfileId: z.string().trim().min(1).nullable().optional(),
  name: z.string().trim().min(1, "Campaign name is required").max(150),
  scriptTemplate: z.string().trim().min(1).max(4000).nullable().optional(),
  scheduledAt: z.coerce.date().nullable().optional(),
  scheduledStartAt: z.coerce.date().nullable().optional(),
  maxAttempts: z.coerce.number().int().min(1).max(10).optional(),
  maxRetries: z.coerce.number().int().min(1).max(10).optional(),
});

export const updateCampaignSchema = z
  .object({
    voiceProfileId: z.string().trim().min(1).nullable().optional(),
    name: z.string().trim().min(1).max(150).optional(),
    scriptTemplate: z.string().trim().min(1).max(4000).nullable().optional(),
    scheduledAt: z.coerce.date().nullable().optional(),
    scheduledStartAt: z.coerce.date().nullable().optional(),
    maxAttempts: z.coerce.number().int().min(1).max(10).optional(),
    maxRetries: z.coerce.number().int().min(1).max(10).optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "At least one field must be provided for update",
  });
