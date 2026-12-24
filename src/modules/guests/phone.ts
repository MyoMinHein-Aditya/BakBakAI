import { ValidationError } from "@/shared/errors/errors";

const E164_REGEX = /^\+[1-9]\d{7,14}$/;

export type PhoneNormalizationResult =
  | { ok: true; phoneE164: string }
  | { ok: false; reason: string };

/**
 * Attempts to normalize a raw phone string into strict E.164 format (`+<country><number>`).
 * Defaults 10-digit local numbers (and 11-digit `0`-prefixed local numbers) to India (`+91`).
 */
export function tryNormalizePhoneE164(
  raw: string,
  defaultCountryCode = "91"
): PhoneNormalizationResult {
  if (typeof raw !== "string") {
    return { ok: false, reason: "Phone number must be a string" };
  }

  let cleaned = raw.trim().replace(/[\s\-().]/g, "");
  if (cleaned.length === 0) {
    return { ok: false, reason: "Phone number is required" };
  }

  if (cleaned.startsWith("00")) {
    cleaned = `+${cleaned.slice(2)}`;
  }

  if (cleaned.startsWith("+")) {
    if (!E164_REGEX.test(cleaned)) {
      return {
        ok: false,
        reason: "Invalid E.164 phone number (expected + followed by 8 to 15 digits)",
      };
    }
    return { ok: true, phoneE164: cleaned };
  }

  if (!/^\d+$/.test(cleaned)) {
    return { ok: false, reason: "Phone number contains invalid characters" };
  }

  let candidate: string;
  if (cleaned.length === 11 && cleaned.startsWith("0")) {
    candidate = `+${defaultCountryCode}${cleaned.slice(1)}`;
  } else if (cleaned.length === 10) {
    candidate = `+${defaultCountryCode}${cleaned}`;
  } else if (
    cleaned.startsWith(defaultCountryCode) &&
    cleaned.length === 10 + defaultCountryCode.length
  ) {
    candidate = `+${cleaned}`;
  } else {
    return {
      ok: false,
      reason:
        "Phone number must be in E.164 format (e.g. +919876543210) or a valid 10-digit local number",
    };
  }

  if (!E164_REGEX.test(candidate)) {
    return { ok: false, reason: "Normalized phone number is not valid E.164" };
  }

  return { ok: true, phoneE164: candidate };
}

/**
 * Normalizes a raw phone string to E.164 or throws `ValidationError`.
 */
export function normalizePhoneE164(raw: string, defaultCountryCode = "91"): string {
  const result = tryNormalizePhoneE164(raw, defaultCountryCode);
  if (!result.ok) {
    throw new ValidationError(result.reason, { phone: raw });
  }
  return result.phoneE164;
}
