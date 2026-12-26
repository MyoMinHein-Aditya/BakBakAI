import { ValidationError } from "@/lib/errors";

const IST_TIMEZONE = "Asia/Kolkata";

const istDateTimeFormatter = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "short",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hour12: true,
});

const istDayKeyFormatter = new Intl.DateTimeFormat("en-CA", {
  timeZone: IST_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
});

/**
 * Formats a UTC Date or ISO timestamp for display in Asia/Kolkata (IST)
 * without manually adding timezone offsets.
 */
export function formatIstDateTime(input: string | Date | null | undefined): string {
  if (!input) return "Unavailable";
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "Unavailable";
  return `${istDateTimeFormatter.format(date)} IST`;
}

/**
 * Returns YYYY-MM-DD in Asia/Kolkata for midnight-accurate daily bucketing.
 */
export function toIstDayKey(input: string | Date): string {
  const date = input instanceof Date ? input : new Date(input);
  if (Number.isNaN(date.getTime())) return "invalid-date";
  return istDayKeyFormatter.format(date);
}

/**
 * Parses and validates an optional UTC date range (`from` / `to`), throwing
 * HTTP 400 ValidationError for malformed dates or inverted ranges.
 */
export function parseUtcDateRange(params: {
  from?: string;
  to?: string;
  defaultDays?: number;
  maxDays?: number;
}): { fromDate: Date; toDate: Date; days: number } {
  const maxDays = params.maxDays ?? 90;
  const defaultDays = Math.min(maxDays, Math.max(1, params.defaultDays ?? 14));

  let toDate: Date;
  if (params.to) {
    const trimmed = params.to.trim();
    toDate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? new Date(`${trimmed}T23:59:59.999Z`)
      : new Date(trimmed);
    if (Number.isNaN(toDate.getTime())) {
      throw new ValidationError("Invalid 'to' date parameter. Use ISO-8601 or YYYY-MM-DD.");
    }
  } else {
    toDate = new Date();
  }

  let fromDate: Date;
  if (params.from) {
    const trimmed = params.from.trim();
    fromDate = /^\d{4}-\d{2}-\d{2}$/.test(trimmed)
      ? new Date(`${trimmed}T00:00:00.000Z`)
      : new Date(trimmed);
    if (Number.isNaN(fromDate.getTime())) {
      throw new ValidationError("Invalid 'from' date parameter. Use ISO-8601 or YYYY-MM-DD.");
    }
  } else {
    fromDate = new Date(toDate.getTime() - defaultDays * 24 * 60 * 60 * 1000);
  }

  if (fromDate.getTime() > toDate.getTime()) {
    throw new ValidationError("'from' date must be earlier than or equal to 'to' date.");
  }

  return { fromDate, toDate, days: defaultDays };
}
