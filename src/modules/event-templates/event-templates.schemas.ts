import { z } from "zod";
import { ValidationError } from "@/shared/errors/errors";
import {
  ASSIGNED_EVENT_TYPES,
  type AssignedEventType,
  type EventSpecificData,
} from "@/modules/event-templates/event-templates.types";

export const assignedEventTypeSchema = z.enum(ASSIGNED_EVENT_TYPES);

const optionalTrimmedString = (max: number) =>
  z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? null : val),
    z.string().trim().max(max).nullable().optional()
  );

const requiredTrimmedString = (label: string, max = 160) =>
  z.string({ required_error: `${label} is required` }).trim().min(1, `${label} is required`).max(max, `${label} must be at most ${max} characters`);

const dateStringSchema = (label: string) =>
  z
    .string({ required_error: `${label} is required` })
    .trim()
    .min(1, `${label} is required`)
    .refine((val) => !Number.isNaN(new Date(val).getTime()), {
      message: `${label} must be a valid date`,
    });

const optionalDateStringSchema = (label: string) =>
  z.preprocess(
    (val) => (typeof val === "string" && val.trim() === "" ? null : val),
    z
      .string()
      .trim()
      .refine((val) => !Number.isNaN(new Date(val).getTime()), {
        message: `${label} must be a valid date`,
      })
      .nullable()
      .optional()
  );

export const birthdayPartyDataSchema = z
  .object({
    birthdayPersonName: requiredTrimmedString("Birthday Person's Name", 120),
    ageTurning: z.coerce
      .number({
        required_error: "Age Turning is required",
        invalid_type_error: "Age Turning must be a valid number",
      })
      .int("Age Turning must be a whole number")
      .min(1, "Age Turning must be at least 1")
      .max(150, "Age Turning must be 150 or less"),
    birthdayDate: dateStringSchema("Birthday Date"),
    theme: optionalTrimmedString(150),
    dressCode: optionalTrimmedString(150),
    specialInstructions: optionalTrimmedString(500),
  })
  .strict();

export const weddingCeremonyDataSchema = z
  .object({
    brideName: requiredTrimmedString("Bride's Name", 120),
    groomName: requiredTrimmedString("Groom's Name", 120),
    familyHostNames: requiredTrimmedString("Family / Host Names", 200),
    weddingDate: dateStringSchema("Wedding Date"),
    ceremonyTime: requiredTrimmedString("Ceremony Time", 60),
    receptionDate: optionalDateStringSchema("Reception Date"),
    receptionVenue: optionalTrimmedString(200),
    dressCode: optionalTrimmedString(150),
    additionalFunctions: optionalTrimmedString(500),
  })
  .strict();

export const engagementCeremonyDataSchema = z
  .object({
    brideToBeName: requiredTrimmedString("Bride-to-be Name", 120),
    groomToBeName: requiredTrimmedString("Groom-to-be Name", 120),
    familyHostNames: requiredTrimmedString("Family / Host Names", 200),
    engagementDate: dateStringSchema("Engagement Date"),
    ceremonyTime: requiredTrimmedString("Ceremony Time", 60),
    dressCode: optionalTrimmedString(150),
    additionalInstructions: optionalTrimmedString(500),
  })
  .strict();

export const weddingAnniversaryDataSchema = z
  .object({
    coupleNames: requiredTrimmedString("Couple's Names", 160),
    anniversaryNumber: z.coerce
      .number({
        required_error: "Anniversary Number is required",
        invalid_type_error: "Anniversary Number must be a valid number",
      })
      .int("Anniversary Number must be a whole number")
      .min(1, "Anniversary Number must be at least 1")
      .max(100, "Anniversary Number must be 100 or less"),
    anniversaryDate: dateStringSchema("Anniversary Date"),
    celebrationType: optionalTrimmedString(150),
    dressCode: optionalTrimmedString(150),
    specialMessage: optionalTrimmedString(500),
  })
  .strict();

export const babyShowerDataSchema = z
  .object({
    parentsToBeNames: requiredTrimmedString("Parent-to-be Name(s)", 160),
    babyShowerDate: dateStringSchema("Baby Shower Date"),
    ceremonyTime: requiredTrimmedString("Ceremony Time", 60),
    theme: optionalTrimmedString(150),
    dressCode: optionalTrimmedString(150),
    giftPreferences: optionalTrimmedString(300),
    specialInstructions: optionalTrimmedString(500),
  })
  .strict();

export const EVENT_SPECIFIC_SCHEMAS: Record<AssignedEventType, z.ZodTypeAny> = {
  birthday_party: birthdayPartyDataSchema,
  wedding_ceremony: weddingCeremonyDataSchema,
  engagement_ceremony: engagementCeremonyDataSchema,
  wedding_anniversary: weddingAnniversaryDataSchema,
  baby_shower: babyShowerDataSchema,
};

export const contactNumberSchema = z
  .string()
  .trim()
  .min(7, "Contact Number must be at least 7 characters")
  .max(25, "Contact Number must be at most 25 characters")
  .regex(/^[+\d\s\-()]+$/, "Contact Number contains invalid characters");

export const eventImageUrlSchema = z.preprocess(
  (val) => (typeof val === "string" && val.trim() === "" ? null : val),
  z
    .string()
    .trim()
    .max(2048, "Event Image URL is too long")
    .refine(
      (val) => val.startsWith("http://") || val.startsWith("https://") || val.startsWith("/"),
      { message: "Event Image URL must start with http://, https://, or /" }
    )
    .nullable()
    .optional()
);

export function isAssignedEventType(value?: string | null): value is AssignedEventType {
  if (!value) return false;
  return (ASSIGNED_EVENT_TYPES as readonly string[]).includes(value);
}

const EVENT_TYPE_ALIASES: Record<string, AssignedEventType> = {
  birthday_party: "birthday_party",
  "birthday party": "birthday_party",
  birthday: "birthday_party",
  wedding_ceremony: "wedding_ceremony",
  "wedding ceremony": "wedding_ceremony",
  wedding: "wedding_ceremony",
  engagement_ceremony: "engagement_ceremony",
  "engagement ceremony": "engagement_ceremony",
  engagement: "engagement_ceremony",
  wedding_anniversary: "wedding_anniversary",
  "wedding anniversary": "wedding_anniversary",
  anniversary: "wedding_anniversary",
  baby_shower: "baby_shower",
  "baby shower": "baby_shower",
  "baby shower (godh bharai)": "baby_shower",
  "godh bharai": "baby_shower",
};

/**
 * Normalizes a human-readable or canonical eventType string to one of the 5 assigned types,
 * or returns null if it does not match any of the 5 assigned event types.
 */
export function resolveAssignedEventType(raw?: string | null): AssignedEventType | null {
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  return EVENT_TYPE_ALIASES[normalized] ?? null;
}

/**
 * Validates `eventSpecificData` strictly against the schema for one of the 5 assigned event types.
 */
export function validateEventSpecificData(
  eventType: AssignedEventType,
  data: unknown
): EventSpecificData {
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    throw new ValidationError("eventSpecificData must be a valid object", {
      fieldErrors: {
        eventSpecificData: ["Event-specific details are required for this event type."],
      },
    });
  }

  const schema = EVENT_SPECIFIC_SCHEMAS[eventType];
  const result = schema.safeParse(data);
  if (!result.success) {
    const fieldErrors: Record<string, string[]> = {};
    for (const issue of result.error.issues) {
      const key = issue.path.join(".") || "eventSpecificData";
      if (!fieldErrors[key]) fieldErrors[key] = [];
      fieldErrors[key].push(issue.message);
    }
    throw new ValidationError("Invalid event-specific details", {
      fieldErrors,
      issues: result.error.issues.map((i) => ({
        path: i.path.join("."),
        message: i.message,
      })),
    });
  }

  return result.data as EventSpecificData;
}
