import { z } from "zod";

export const listVoicesQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  languageCode: z.string().trim().min(2).max(20).optional(),
  type: z.enum(["SYSTEM", "CUSTOM", "CLONED"]).optional(),
  search: z.string().trim().min(1).max(100).optional(),
});

export const createVoiceSchema = z.object({
  name: z.string().trim().min(1, "Voice name is required").max(120),
  provider: z.string().trim().min(1).max(60).default("sarvam"),
  speakerId: z.string().trim().min(1).max(120).optional(),
  providerVoiceId: z.string().trim().min(1).max(120).optional(),
  languageCode: z.string().trim().min(2).max(20).default("hi-IN"),
  gender: z.string().trim().min(1).max(32).nullable().optional(),
  sampleAudioKey: z.string().trim().min(1).max(500).nullable().optional(),
  sampleAudioUrl: z.string().trim().min(1).max(500).nullable().optional(),
});

export const updateVoiceSchema = z
  .object({
    name: z.string().trim().min(1).max(120).optional(),
    provider: z.string().trim().min(1).max(60).optional(),
    speakerId: z.string().trim().min(1).max(120).optional(),
    providerVoiceId: z.string().trim().min(1).max(120).optional(),
    languageCode: z.string().trim().min(2).max(20).optional(),
    gender: z.string().trim().min(1).max(32).nullable().optional(),
    sampleAudioKey: z.string().trim().min(1).max(500).nullable().optional(),
    sampleAudioUrl: z.string().trim().min(1).max(500).nullable().optional(),
    isActive: z.boolean().optional(),
  })
  .refine((data) => Object.values(data).some((value) => value !== undefined), {
    message: "At least one field must be provided for update",
  });
