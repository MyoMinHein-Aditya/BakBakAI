import { buildEventSystemPrompt } from "@/modules/voice-providers/bolna-catalog";

export interface DynamicEventPromptInput {
  eventType?: string | null;
  eventTitle: string;
  celebratedPerson?: string | null;
  hostName?: string | null;
  callingOnBehalfOf?: string | null;
  eventDate?: Date | string | null;
  eventTime?: string | null;
  timezone?: string | null;
  venue?: string | null;
  venueAddress?: string | null;
  description?: string | null;
  customerScript?: string | null;
}

export interface GuestContextInput {
  guestName?: string | null;
}

export interface ComposedCallPrompt {
  /** Layer 1: Exact preserved platform Base System Prompt (never edited by users). */
  baseSystemPrompt: string;
  /** Layer 2: Dynamic event-specific prompt generated from the Event's DB fields. */
  eventPrompt: string;
  /** Guest-specific runtime context (never includes phone number for spoken output). */
  guestContext: string;
  /** Combined final prompt: Layer 1 -> Layer 2 -> Guest context. */
  finalPrompt: string;
  /** Resolved safe values for Bolna `user_data` variable injection. */
  resolvedVariables: {
    guestName: string;
    hostName: string;
    eventName: string;
    eventType: string;
    eventDate: string;
    eventTime: string;
    venue: string;
  };
}

/**
 * Resolves relative date strings (e.g. "today", "tomorrow") or Date/ISO values
 * into a clear, unambiguous human-readable date in the event's timezone.
 */
export function resolveEventDateString(
  rawDate?: Date | string | null,
  timezone = "Asia/Kolkata",
  now: Date = new Date()
): string {
  if (!rawDate) return "";

  let target: Date | null = null;
  if (rawDate instanceof Date) {
    target = Number.isNaN(rawDate.getTime()) ? null : rawDate;
  } else {
    const trimmed = rawDate.trim();
    const lower = trimmed.toLowerCase();
    if (lower === "today") {
      target = new Date(now);
    } else if (lower === "tomorrow") {
      target = new Date(now.getTime() + 24 * 60 * 60 * 1000);
    } else {
      const parsed = new Date(trimmed);
      target = Number.isNaN(parsed.getTime()) ? null : parsed;
      if (!target) return trimmed;
    }
  }

  if (!target) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone || "Asia/Kolkata",
      day: "numeric",
      month: "long",
      year: "numeric",
    }).format(target);
  } catch {
    return target.toISOString().slice(0, 10);
  }
}

/**
 * Resolves a human-readable time in the event's timezone when no explicit time string is given.
 */
export function resolveEventTimeString(
  explicitTime?: string | null,
  rawDate?: Date | string | null,
  timezone = "Asia/Kolkata"
): string {
  if (explicitTime && explicitTime.trim().length > 0) {
    return explicitTime.trim();
  }
  if (!rawDate) return "";
  const target = rawDate instanceof Date ? rawDate : new Date(rawDate);
  if (Number.isNaN(target.getTime())) return "";
  try {
    return new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone || "Asia/Kolkata",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).format(target);
  } catch {
    return "";
  }
}

function interpolateSafeTokens(
  template: string,
  values: {
    guestName: string;
    hostName: string;
    eventName: string;
    eventDate: string;
    eventTime: string;
    venue: string;
  }
): string {
  const map: Record<string, string> = {
    guest_name: values.guestName,
    customer_name: values.guestName,
    host_name: values.hostName,
    event_name: values.eventName,
    event_date: values.eventDate,
    event_time: values.eventTime,
    venue: values.venue,
  };

  return template
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => map[key.toLowerCase()] ?? "")
    .replace(/\{\s*([a-zA-Z0-9_]+)\s*\}/g, (_m, key: string) => map[key.toLowerCase()] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

/**
 * Layer 2: Builds the Dynamic User Event Prompt for any event type
 * (Birthday Party, Wedding, Anniversary, Kitty Party, Family Function, Engagement, Custom).
 * Never modifies the Fixed Base System Prompt and never includes phone numbers.
 */
export function buildDynamicEventPrompt(
  event: DynamicEventPromptInput,
  resolved: {
    eventDate: string;
    eventTime: string;
    venue: string;
    hostName: string;
    eventType: string;
  }
): string {
  const lines: string[] = [
    "## LAYER 2 — DYNAMIC USER EVENT PROMPT",
    `Event Type: ${resolved.eventType}`,
    `Event Name: ${event.eventTitle.trim()}`,
  ];

  if (event.celebratedPerson?.trim()) {
    lines.push(`Celebrated Person: ${event.celebratedPerson.trim()}`);
  }
  if (resolved.hostName) {
    lines.push(`Host / Family: ${resolved.hostName}`);
  }
  if (event.callingOnBehalfOf?.trim()) {
    lines.push(`Calling On Behalf Of: ${event.callingOnBehalfOf.trim()}`);
  }
  if (resolved.eventDate) {
    lines.push(`Event Date: ${resolved.eventDate}`);
  }
  if (resolved.eventTime) {
    lines.push(`Event Time: ${resolved.eventTime}`);
  }
  if (resolved.venue) {
    lines.push(`Venue: ${resolved.venue}`);
  }
  if (event.description?.trim()) {
    lines.push(`Event Description: ${event.description.trim()}`);
  }

  lines.push(
    "",
    `Personally invite the guest to ${event.eventTitle.trim()}${resolved.hostName ? ` on behalf of ${resolved.hostName}` : ""}.`,
    "Use the selected voice's grammatical gender consistently without mixing masculine and feminine forms."
  );

  return lines.join("\n");
}

/**
 * Centralized Two-Layer Prompt Composer.
 * Order:
 * 1. Existing Fixed Base System Prompt (preserved verbatim via `buildEventSystemPrompt`)
 * 2. Dynamic User Event Prompt
 * 3. Current Guest-Specific Information (never exposes phone numbers in spoken output)
 */
export function composeInvitationPrompt(params: {
  event: DynamicEventPromptInput;
  guest: GuestContextInput;
  voiceLabel?: string | null;
  voiceCategory?: string | null;
  now?: Date;
}): ComposedCallPrompt {
  const timezone = params.event.timezone?.trim() || "Asia/Kolkata";
  const guestName = params.guest.guestName?.trim() || "Guest";
  const hostName =
    params.event.hostName?.trim() || params.event.callingOnBehalfOf?.trim() || "the host family";
  const eventType = params.event.eventType?.trim() || "Event";
  const eventDate = resolveEventDateString(params.event.eventDate, timezone, params.now);
  const eventTime = resolveEventTimeString(params.event.eventTime, params.event.eventDate, timezone);
  const venueParts = [params.event.venue?.trim(), params.event.venueAddress?.trim()].filter(Boolean);
  const venue = venueParts.join(", ");

  const resolvedVariables = {
    guestName,
    hostName,
    eventName: params.event.eventTitle.trim(),
    eventType,
    eventDate,
    eventTime,
    venue,
  };

  // Resolve any user-entered script placeholders before inserting into the prompt layers.
  const renderedCustomerScript = params.event.customerScript?.trim()
    ? interpolateSafeTokens(params.event.customerScript, resolvedVariables)
    : undefined;

  // Layer 1: Existing Fixed Base System Prompt (UNMODIFIED).
  const baseSystemPrompt = buildEventSystemPrompt({
    eventTitle: resolvedVariables.eventName,
    customerPrompt: renderedCustomerScript,
    venue: venue || null,
    startsAtIso: eventDate ? (eventTime ? `${eventDate}, ${eventTime}` : eventDate) : null,
    voiceLabel: params.voiceLabel ?? null,
    voiceCategory: params.voiceCategory ?? null,
  });

  // Layer 2: Dynamic User Event Prompt.
  const eventPrompt = buildDynamicEventPrompt(params.event, {
    eventDate,
    eventTime,
    venue,
    hostName,
    eventType,
  });

  // Layer 3: Current Guest-Specific Information (phone number intentionally excluded).
  const guestContext = [
    "## CURRENT GUEST CONTEXT",
    `Guest Name: ${guestName}`,
    `Address guest politely as: ${guestName} Ji (in Hindi/Marathi) or ${guestName} (in English).`,
    "Never read or speak the guest's phone number aloud.",
  ].join("\n");

  // Ensure zero unresolved {{placeholder}} tokens leak into the final composed prompt.
  const finalPrompt = interpolateSafeTokens(
    [baseSystemPrompt, "", eventPrompt, "", guestContext].join("\n"),
    resolvedVariables
  );

  return {
    baseSystemPrompt,
    eventPrompt,
    guestContext,
    finalPrompt,
    resolvedVariables,
  };
}
