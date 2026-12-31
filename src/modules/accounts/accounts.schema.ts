import { z } from "zod";

/** Accepts a 10-digit Indian mobile number or any E.164 number. */
export function normalizePhone(value: string): string | null {
  const compact = value.replace(/[\s()-]/g, "");
  if (/^[6-9]\d{9}$/.test(compact)) {
    return `+91${compact}`;
  }
  return /^\+[1-9]\d{7,14}$/.test(compact) ? compact : null;
}

const phone = z.string().transform((value, context) => {
  const normalized = normalizePhone(value);
  if (!normalized) {
    context.addIssue({ code: z.ZodIssueCode.custom, message: "Enter a valid phone number" });
    return z.NEVER;
  }
  return normalized;
});

export const registerSchema = z
  .object({
    name: z.string().trim().min(1, "Enter your name").max(100),
    email: z.string().trim().toLowerCase().email("Enter a valid email address").max(254),
    phone,
    password: z.string().min(8, "Use at least 8 characters").max(128),
  })
  .strict();

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(1, "Enter your email or phone number").max(254),
    password: z.string().min(1, "Enter your password").max(128),
  })
  .strict();

export type RegisterInput = z.infer<typeof registerSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
