import { getServerEnv, resolveSarvamLlmModel } from "@/config/env";
import { resolveCanonicalSarvamConfig } from "@/modules/voice/sarvam-config";
import { VOICE_REGISTRY } from "@/modules/voice/tts-compatibility";
import {
  buildCanonicalOpeningLine,
  buildIdentityOnlyLine,
  buildShortGreetingLine,
  buildTwoStageInvitationLine,
  normalizeAgentGender,
  resolveEventCategory,
  validateEventReadinessForInvitation,
} from "@/modules/voice/event-categories";
import { resolveEventPrompt } from "@/modules/voice/prompt-registry";
import {
  buildUniversalSystemPrompt,
  extractStructuredEventDetails,
  interpolateTemplatePlaceholders,
  resolveOrganizerIdentity,
} from "@/modules/voice/universal-agent";
import type { CallRecord } from "@/modules/voice/session";

const HINDI_WEEKDAYS = [
  "रविवार",
  "सोमवार",
  "मंगलवार",
  "बुधवार",
  "गुरुवार",
  "शुक्रवार",
  "शनिवार",
];

const HINDI_MONTHS = [
  "जनवरी",
  "फरवरी",
  "मार्च",
  "अप्रैल",
  "मई",
  "जून",
  "जुलाई",
  "अगस्त",
  "सितंबर",
  "अक्टूबर",
  "नवंबर",
  "दिसंबर",
];

export function formatEventWhen(
  date: Date,
  timezone: string
): { date: string; time: string } {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone: timezone,
      weekday: "short",
      year: "numeric",
      month: "numeric",
      day: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: false,
    }).formatToParts(date);
    const get = (t: Intl.DateTimeFormatPartTypes) => parts.find((p) => p.type === t)?.value ?? "";
    const dayNum = Number(get("day"));
    const monthNum = Number(get("month"));
    const yearNum = Number(get("year"));
    const hour24 = Number(get("hour")) % 24;
    const minute = get("minute");
    const weekdayMap: Record<string, string> = {
      Sun: HINDI_WEEKDAYS[0]!,
      Mon: HINDI_WEEKDAYS[1]!,
      Tue: HINDI_WEEKDAYS[2]!,
      Wed: HINDI_WEEKDAYS[3]!,
      Thu: HINDI_WEEKDAYS[4]!,
      Fri: HINDI_WEEKDAYS[5]!,
      Sat: HINDI_WEEKDAYS[6]!,
    };
    const hindiWeekday = weekdayMap[get("weekday")] ?? "";
    const hindiMonth = HINDI_MONTHS[monthNum - 1] ?? "";
    const formattedDate = [hindiWeekday ? `${hindiWeekday},` : "", dayNum, hindiMonth, yearNum]
      .filter(Boolean)
      .join(" ");

    const period =
      hour24 >= 4 && hour24 < 12
        ? "सुबह"
        : hour24 >= 12 && hour24 < 16
          ? "दोपहर"
          : hour24 >= 16 && hour24 < 20
            ? "शाम"
            : "रात";
    const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
    const formattedTime = `${period} ${hour12}:${minute} बजे`;
    return { date: formattedDate, time: formattedTime };
  } catch {
    return { date: date.toISOString().slice(0, 10), time: date.toISOString().slice(11, 16) };
  }
}

export interface BuildCallRecordInput {
  attemptId: string;
  guest: {
    name: string | null;
    preferredLanguage?: string | null;
  };
  campaign?: {
    scriptTemplate?: string | null;
    languageCode?: string | null;
    voiceProfile?: { speakerId: string; languageCode: string } | null;
  } | null;
  event: {
    id: string;
    organizationId?: string | null;
    title: string;
    eventType?: string | null;
    description?: string | null;
    organizerName?: string | null;
    startsAt: Date;
    endsAt?: Date | null;
    venue?: string | null;
    venueAddress?: string | null;
    dressCode?: string | null;
    eventTheme?: string | null;
    additionalEventDetails?: string | null;
    agentGender?: string | null;
    timezone: string;
    scriptTemplate?: string | null;
    languageCode?: string | null;
    defaultVoiceProfile?: { speakerId: string; languageCode: string; gender?: string | null } | null;
    organization?: { name: string } | null;
    user: { name: string | null };
  };
}

/**
 * Shared authoritative CallRecord builder used by BOTH Exotel telephony (`loadCallFromDb`)
 * and Browser Web Call testing (`createBrowserWebCallSession`).
 */
export function buildCallRecordFromEventContext(inputData: BuildCallRecordInput): CallRecord {
  const { guest, event } = inputData;
  const campaign = inputData.campaign ?? null;
  const when = formatEventWhen(event.startsAt, event.timezone);
  const rawScript = campaign?.scriptTemplate ?? event.scriptTemplate ?? null;
  const extractedMeta = extractStructuredEventDetails({
    scriptTemplate: rawScript,
    eventName: event.title,
    additionalEventDetails: event.additionalEventDetails,
    description: event.description,
  });
  const resolvedOrganizer = resolveOrganizerIdentity({
    explicitOrganizerName: event.organizerName ?? extractedMeta.organizerName,
    creatorDisplayName: event.user.name,
    organizationName: event.organization?.name,
  });
  const birthdayPersonName = extractedMeta.birthdayPersonName;

  const env = getServerEnv();
  const agentGender = normalizeAgentGender(event.agentGender ?? event.defaultVoiceProfile?.gender);
  const rawSpeaker =
    campaign?.voiceProfile?.speakerId ?? event.defaultVoiceProfile?.speakerId ?? null;
  const rawSpeakerEntry = rawSpeaker
    ? VOICE_REGISTRY.find((v) => v.voiceId === rawSpeaker)
    : undefined;
  const genderMatchedSpeaker =
    rawSpeakerEntry && rawSpeakerEntry.gender === agentGender
      ? rawSpeaker
      : agentGender === "female"
        ? "kavya_hi_conversational"
        : "shubh_enhi_ads";

  const canonical = resolveCanonicalSarvamConfig(env, {
    agentConfig: {
      ttsSpeaker: genderMatchedSpeaker,
      languageCode:
        guest.preferredLanguage ||
        campaign?.languageCode ||
        campaign?.voiceProfile?.languageCode ||
        event.languageCode ||
        event.defaultVoiceProfile?.languageCode ||
        "hi-IN",
    },
  });
  const languageCode = canonical.languageCode;
  const ttsSpeaker = canonical.ttsSpeaker;

  const systemPrompt = buildUniversalSystemPrompt({
    eventContext: {
      eventId: event.id,
      contactName: guest.name,
      organizerName: event.organizerName ?? extractedMeta.organizerName,
      creatorName: event.user.name,
      organizationName: event.organization?.name,
      birthdayPersonName,
      ageTurning: extractedMeta.ageTurning,
      eventType: event.eventType,
      eventName: event.title,
      eventDescription: event.description,
      eventDate: when.date,
      startTime: when.time,
      endTime: event.endsAt ? formatEventWhen(event.endsAt, event.timezone).time : null,
      venueName: event.venue,
      venueAddress: event.venueAddress,
      dressCode: event.dressCode ?? extractedMeta.dressCode,
      eventTheme: event.eventTheme ?? extractedMeta.eventTheme,
      preferredLanguage: languageCode,
      agentGender: event.agentGender ?? event.defaultVoiceProfile?.gender ?? "male",
      invitationMessage: event.scriptTemplate,
      additionalEventDetails: event.additionalEventDetails ?? extractedMeta.specialInstructions,
    },
    campaignInstructions: campaign?.scriptTemplate ?? event.scriptTemplate ?? null,
    currentState: "WAITING_FOR_GREETING",
  });

  const themeVal = event.eventTheme ?? extractedMeta.eventTheme;
  const dressVal = event.dressCode ?? extractedMeta.dressCode;
  const extraVal = event.additionalEventDetails ?? extractedMeta.specialInstructions;
  const categoryId = resolveEventCategory(event.eventType, event.title, rawScript);
  const resolvedPromptMeta = resolveEventPrompt({
    eventType: categoryId,
    agentGender,
    promptVersion: "v1",
  });
  const mainEntity =
    extractedMeta.mainEntity ?? resolvedOrganizer.organizerName ?? event.title;
  const interpolatedCustomScript = rawScript
    ? interpolateTemplatePlaceholders(rawScript, {
        guestName: guest.name,
        organizerName: resolvedOrganizer.organizerName,
        celebrantName: birthdayPersonName,
        eventName: event.title,
        eventDate: when.date,
        eventTime: when.time,
        venueName: event.venue,
        eventTheme: themeVal,
        dressCode: dressVal,
      })
    : "";
  const invitationSummary = buildTwoStageInvitationLine({
    recipientName: guest.name,
    category: categoryId,
    eventName: event.title,
    mainEntity,
    ageTurning: extractedMeta.ageTurning,
    eventDate: when.date,
    startTime: when.time,
    venueName: event.venue,
    venueAddress: event.venueAddress,
    eventTheme: themeVal,
    dressCode: dressVal,
    customScript: interpolatedCustomScript || null,
    includeOptionalDetails: false,
  });
  const readiness = validateEventReadinessForInvitation({
    organizerName: resolvedOrganizer.organizerName,
    eventCategory: categoryId,
    eventName: event.title,
    mainEntity: extractedMeta.mainEntity ?? resolvedOrganizer.organizerName,
    eventDate: when.date,
    startTime: when.time,
    venueName: event.venue,
    eventTheme: themeVal,
    scriptTemplate: rawScript,
  });

  return {
    attemptId: inputData.attemptId,
    systemPrompt,
    openingLine: buildCanonicalOpeningLine({
      recipientName: guest.name,
      organizerName: resolvedOrganizer.organizerName,
      eventName: event.title,
      gender: agentGender,
    }),
    shortGreetingLine: buildShortGreetingLine(guest.name),
    identityLine: buildIdentityOnlyLine({
      organizerName: resolvedOrganizer.organizerName,
      eventName: event.title,
      gender: agentGender,
    }),
    recipientName: guest.name,
    agentGender,
    invitationSummary,
    eventFacts: {
      eventName: event.title,
      categoryDisplayName: categoryId,
      mainEntity: extractedMeta.mainEntity,
      birthdayPersonName: birthdayPersonName ?? null,
      ageTurning: extractedMeta.ageTurning ?? null,
      organizerName: resolvedOrganizer.organizerName,
      eventDate: when.date || null,
      startTime: when.time || null,
      venueName: event.venue ?? null,
      venueAddress: event.venueAddress ?? null,
      eventTheme: themeVal ?? null,
      dressCode: dressVal ?? null,
      additionalDetails: extraVal ?? null,
    },
    languageCode,
    ttsSpeaker,
    ttsModel: env.SARVAM_TTS_MODEL,
    promptId: resolvedPromptMeta.promptId,
    promptVersion: resolvedPromptMeta.promptVersion,
    sharedContractVersion: resolvedPromptMeta.sharedContractVersion,
    campaignPromptLoaded: Boolean(rawScript?.trim()),
    eventContextLoaded: Boolean(event.title),
    promptAudit: {
      category: categoryId,
      agentGender,
      readinessReady: readiness.ready,
      missingFields: readiness.missingFields,
      hasRecipientName: Boolean(guest.name?.trim()),
      hasBirthdayPersonName: Boolean(birthdayPersonName),
      birthdayPersonName: birthdayPersonName ?? null,
      ageTurning: extractedMeta.ageTurning ?? null,
      hasMainEntity: Boolean(extractedMeta.mainEntity),
      hasOrganizerName: Boolean(resolvedOrganizer.organizerName),
      organizerDisplay: resolvedOrganizer.organizerName ?? "event organizer",
      organizerSource: resolvedOrganizer.source,
      hasVenue: Boolean(event.venue),
      venueName: event.venue ?? null,
      hasDate: Boolean(when.date),
      eventDate: when.date || null,
      hasTime: Boolean(when.time),
      startTime: when.time || null,
      hasTheme: Boolean(themeVal),
      eventTheme: themeVal ?? null,
      hasDressCode: Boolean(dressVal),
      hasAdditionalDetails: Boolean(extraVal),
    },
    llmProvider: env.LLM_PROVIDER,
    llmModel: resolveSarvamLlmModel(env),
  };
}
