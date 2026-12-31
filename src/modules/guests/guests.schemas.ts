import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { tryNormalizePhoneE164 } from "@/modules/guests/phone";
import type {
  CreateGuestInput,
  ImportContactsInput,
  UpdateGuestInput,
} from "@/modules/guests/guests.types";

function buildMetadata(params: {
  metadata?: Record<string, unknown> | null;
  relationshipTag?: string | null;
  maxPartySize?: number | null;
  notes?: string | null;
}): Prisma.InputJsonValue | null | undefined {
  const hasExtra =
    params.relationshipTag !== undefined ||
    params.maxPartySize !== undefined ||
    params.notes !== undefined;

  if (params.metadata === undefined && !hasExtra) {
    return undefined;
  }

  if (params.metadata === null && !hasExtra) {
    return null;
  }

  const merged: Record<string, unknown> = { ...(params.metadata ?? {}) };
  if (params.relationshipTag !== undefined) merged.relationshipTag = params.relationshipTag;
  if (params.maxPartySize !== undefined) merged.maxPartySize = params.maxPartySize;
  if (params.notes !== undefined) merged.notes = params.notes;
  return merged as Prisma.InputJsonValue;
}

const rawCreateGuestSchema = z
  .object({
    eventId: z.string().trim().min(1, "eventId is required"),
    name: z.string().trim().min(1).max(200).nullable().optional(),
    phone: z.string().trim().min(1).optional(),
    phoneE164: z.string().trim().min(1).optional(),
    preferredLanguage: z.string().trim().min(2).max(20).nullable().optional(),
    isEligible: z.boolean().optional(),
    relationshipTag: z.string().trim().max(100).nullable().optional(),
    maxPartySize: z.number().int().min(1).max(50).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    metadata: z.record(z.unknown()).nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const rawPhone = data.phone ?? data.phoneE164;
    if (!rawPhone) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "phone is required",
        path: ["phone"],
      });
      return;
    }

    const normalized = tryNormalizePhoneE164(rawPhone);
    if (!normalized.ok) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: normalized.reason,
        path: [data.phone !== undefined ? "phone" : "phoneE164"],
      });
    }
  });

export const createGuestSchema = rawCreateGuestSchema.transform((data): CreateGuestInput => {
  const rawPhone = (data.phone ?? data.phoneE164)!;
  const normalized = tryNormalizePhoneE164(rawPhone);
  if (!normalized.ok) {
    throw new Error(normalized.reason);
  }
  const metadata = buildMetadata(data);

  return {
    eventId: data.eventId,
    ...(data.name !== undefined ? { name: data.name } : {}),
    phoneE164: normalized.phoneE164,
    ...(data.preferredLanguage !== undefined ? { preferredLanguage: data.preferredLanguage } : {}),
    ...(data.isEligible !== undefined ? { isEligible: data.isEligible } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
});

const rawUpdateGuestSchema = z
  .object({
    name: z.string().trim().min(1).max(200).nullable().optional(),
    phone: z.string().trim().min(1).optional(),
    phoneE164: z.string().trim().min(1).optional(),
    preferredLanguage: z.string().trim().min(2).max(20).nullable().optional(),
    isEligible: z.boolean().optional(),
    relationshipTag: z.string().trim().max(100).nullable().optional(),
    maxPartySize: z.number().int().min(1).max(50).nullable().optional(),
    notes: z.string().trim().max(1000).nullable().optional(),
    metadata: z.record(z.unknown()).nullable().optional(),
  })
  .strict()
  .superRefine((data, ctx) => {
    const rawPhone = data.phone ?? data.phoneE164;
    if (rawPhone !== undefined) {
      const normalized = tryNormalizePhoneE164(rawPhone);
      if (!normalized.ok) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: normalized.reason,
          path: [data.phone !== undefined ? "phone" : "phoneE164"],
        });
      }
    }
  });

export const updateGuestSchema = rawUpdateGuestSchema.transform((data): UpdateGuestInput => {
  const rawPhone = data.phone ?? data.phoneE164;
  let phoneE164: string | undefined;
  if (rawPhone !== undefined) {
    const normalized = tryNormalizePhoneE164(rawPhone);
    if (!normalized.ok) {
      throw new Error(normalized.reason);
    }
    phoneE164 = normalized.phoneE164;
  }

  const metadata = buildMetadata(data);

  return {
    ...(data.name !== undefined ? { name: data.name } : {}),
    ...(phoneE164 !== undefined ? { phoneE164 } : {}),
    ...(data.preferredLanguage !== undefined ? { preferredLanguage: data.preferredLanguage } : {}),
    ...(data.isEligible !== undefined ? { isEligible: data.isEligible } : {}),
    ...(metadata !== undefined ? { metadata } : {}),
  };
});

export const listGuestsQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  eventId: z.string().trim().min(1).optional(),
  search: z.string().trim().min(1).max(200).optional(),
  isEligible: z
    .enum(["true", "false"])
    .transform((val) => val === "true")
    .optional(),
});

export const importContactsSchema: z.ZodType<ImportContactsInput> = z
  .object({
    eventId: z.string().trim().min(1, "eventId is required"),
    csvText: z.string().min(1, "csvText is required"),
  })
  .strict();
