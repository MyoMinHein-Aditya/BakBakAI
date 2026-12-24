import type {
  AssignedEventType,
  BabyShowerData,
  BirthdayPartyData,
  EngagementCeremonyData,
  EventSpecificData,
  RenderedInvitationContent,
  WeddingAnniversaryData,
  WeddingCeremonyData,
} from "@/modules/event-templates/event-templates.types";

export interface InvitationRenderInput {
  eventType: AssignedEventType;
  eventName: string;
  hostName: string;
  venueName: string;
  venueAddress: string;
  eventDate: string;
  eventTime: string;
  description?: string | null;
  eventSpecificData?: Partial<EventSpecificData> | Record<string, unknown> | null;
  guestName?: string | null;
}

function formatOrdinal(num: number): string {
  const mod100 = num % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${num}th`;
  switch (num % 10) {
    case 1:
      return `${num}st`;
    case 2:
      return `${num}nd`;
    case 3:
      return `${num}rd`;
    default:
      return `${num}th`;
  }
}

function formatDisplayDate(raw?: string | null): string {
  if (!raw) return "";
  const trimmed = String(raw).trim();
  if (!trimmed) return "";
  const d = new Date(trimmed);
  if (Number.isNaN(d.getTime())) return trimmed;
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "long",
    year: "numeric",
  }).format(d);
}

function cleanStr(val: unknown): string {
  return typeof val === "string" ? val.trim() : val !== null && val !== undefined ? String(val).trim() : "";
}

/**
 * Interpolates `{{key}}` placeholders cleanly, stripping any unresolved tokens
 * so raw placeholder syntax never appears in guest-facing output.
 */
export function interpolateInvitationPlaceholders(
  template: string,
  variables: Record<string, string>
): string {
  return template
    .replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_m, key: string) => variables[key] ?? "")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function buildVariables(input: InvitationRenderInput): Record<string, string> {
  const spec = (input.eventSpecificData ?? {}) as Record<string, unknown>;
  const ageNum = Number(spec.ageTurning);
  const annivNum = Number(spec.anniversaryNumber);

  return {
    guestName: cleanStr(input.guestName) || "Guest",
    hostName: cleanStr(input.hostName) || "the host",
    eventName: cleanStr(input.eventName),
    eventDate: formatDisplayDate(input.eventDate) || cleanStr(input.eventDate),
    eventTime: cleanStr(input.eventTime),
    venueName: cleanStr(input.venueName),
    venueAddress: cleanStr(input.venueAddress),
    eventDescription: cleanStr(input.description),
    birthdayPersonName: cleanStr(spec.birthdayPersonName),
    ageTurning: Number.isFinite(ageNum) && ageNum > 0 ? formatOrdinal(ageNum) : cleanStr(spec.ageTurning),
    birthdayDate: formatDisplayDate(cleanStr(spec.birthdayDate)),
    theme: cleanStr(spec.theme),
    dressCode: cleanStr(spec.dressCode),
    specialInstructions: cleanStr(spec.specialInstructions),
    brideName: cleanStr(spec.brideName),
    groomName: cleanStr(spec.groomName),
    familyHostNames: cleanStr(spec.familyHostNames),
    weddingDate: formatDisplayDate(cleanStr(spec.weddingDate)),
    ceremonyTime: cleanStr(spec.ceremonyTime),
    receptionDate: formatDisplayDate(cleanStr(spec.receptionDate)),
    receptionVenue: cleanStr(spec.receptionVenue),
    additionalFunctions: cleanStr(spec.additionalFunctions),
    brideToBeName: cleanStr(spec.brideToBeName),
    groomToBeName: cleanStr(spec.groomToBeName),
    engagementDate: formatDisplayDate(cleanStr(spec.engagementDate)),
    additionalInstructions: cleanStr(spec.additionalInstructions),
    coupleNames: cleanStr(spec.coupleNames),
    anniversaryNumber:
      Number.isFinite(annivNum) && annivNum > 0 ? formatOrdinal(annivNum) : cleanStr(spec.anniversaryNumber),
    anniversaryDate: formatDisplayDate(cleanStr(spec.anniversaryDate)),
    celebrationType: cleanStr(spec.celebrationType),
    specialMessage: cleanStr(spec.specialMessage),
    parentsToBeNames: cleanStr(spec.parentsToBeNames),
    babyShowerDate: formatDisplayDate(cleanStr(spec.babyShowerDate)),
    giftPreferences: cleanStr(spec.giftPreferences),
  };
}

/**
 * Generates an editable voice script using only the platform's supported `{variable}` tokens
 * (`{guest_name}`, `{host_name}`, `{event_name}`, `{event_date}`, `{event_time}`, `{venue}`)
 * with event-specific details woven in cleanly.
 */
export function buildEditableVoiceScript(
  eventType: AssignedEventType,
  specRaw?: Partial<EventSpecificData> | Record<string, unknown> | null
): string {
  const spec = (specRaw ?? {}) as Record<string, unknown>;

  switch (eventType) {
    case "birthday_party": {
      const data = spec as Partial<BirthdayPartyData>;
      const person = cleanStr(data.birthdayPersonName);
      const age = Number(data.ageTurning);
      const milestone =
        person && Number.isFinite(age) && age > 0
          ? `${person}'s ${formatOrdinal(age)} birthday`
          : person
            ? `${person}'s birthday`
            : "{event_name}";
      const extras = [
        cleanStr(data.theme) ? `The theme is ${cleanStr(data.theme)}.` : "",
        cleanStr(data.dressCode) ? `Dress code: ${cleanStr(data.dressCode)}.` : "",
      ]
        .filter(Boolean)
        .join(" ");
      return [
        `Hello {guest_name}, {host_name} warmly invites you to celebrate ${milestone} on {event_date} at {event_time}.`,
        `The celebration will take place at {venue}.${extras ? ` ${extras}` : ""}`,
        "We would love to have you join us! Will you be able to attend?",
      ].join("\n\n");
    }

    case "wedding_ceremony": {
      const data = spec as Partial<WeddingCeremonyData>;
      const bride = cleanStr(data.brideName);
      const groom = cleanStr(data.groomName);
      const couple = bride && groom ? `${bride} and ${groom}` : "{event_name}";
      const host = cleanStr(data.familyHostNames) || "{host_name}";
      const reception = cleanStr(data.receptionVenue)
        ? ` Reception will follow at ${cleanStr(data.receptionVenue)}${cleanStr(data.receptionDate) ? ` on ${formatDisplayDate(cleanStr(data.receptionDate))}` : ""}.`
        : "";
      return [
        `Namaste {guest_name} Ji, ${host} respectfully invite you to the wedding ceremony of ${couple} on {event_date} at {event_time}.`,
        `The ceremony will be held at {venue}.${reception}`,
        "Your blessings and presence will mean a lot to the family. May we confirm your attendance?",
      ].join("\n\n");
    }

    case "engagement_ceremony": {
      const data = spec as Partial<EngagementCeremonyData>;
      const bride = cleanStr(data.brideToBeName);
      const groom = cleanStr(data.groomToBeName);
      const couple = bride && groom ? `${bride} and ${groom}` : "{event_name}";
      const host = cleanStr(data.familyHostNames) || "{host_name}";
      return [
        `Hello {guest_name} Ji, ${host} joyfully invite you to celebrate the engagement ceremony of ${couple} on {event_date} at {event_time}.`,
        `The engagement will take place at {venue}.`,
        "We would be delighted to celebrate this special milestone with you. Will you be able to join us?",
      ].join("\n\n");
    }

    case "wedding_anniversary": {
      const data = spec as Partial<WeddingAnniversaryData>;
      const couple = cleanStr(data.coupleNames) || "{event_name}";
      const num = Number(data.anniversaryNumber);
      const milestone = Number.isFinite(num) && num > 0 ? `${formatOrdinal(num)} wedding anniversary` : "wedding anniversary";
      return [
        `Hello {guest_name}, {host_name} warmly invites you to celebrate the ${milestone} of ${couple} on {event_date} at {event_time}.`,
        "The celebration will be held at {venue}.",
        "It would be wonderful to have you with us on this special evening. Can we count on your presence?",
      ].join("\n\n");
    }

    case "baby_shower": {
      const data = spec as Partial<BabyShowerData>;
      const parents = cleanStr(data.parentsToBeNames);
      const subject = parents ? `the Baby Shower (Godh Bharai) of ${parents}` : "{event_name}";
      return [
        `Hello {guest_name} Ji, {host_name} warmly invites you to ${subject} on {event_date} at {event_time}.`,
        "The celebration will be held at {venue}.",
        "Your warm wishes and blessings mean so much to the family. Will you be able to join us?",
      ].join("\n\n");
    }
  }
}

/**
 * Renders both Voice Invitation context and WhatsApp Invitation message for any of the 5 event types.
 * Uses dynamic placeholders and never hardcodes personal details.
 */
export function renderInvitationContent(
  input: InvitationRenderInput
): RenderedInvitationContent {
  const vars = buildVariables(input);

  let voiceTemplate = "";
  let whatsappLines: string[] = [];

  switch (input.eventType) {
    case "birthday_party": {
      const personPart = vars.birthdayPersonName
        ? `${vars.birthdayPersonName}'s${vars.ageTurning ? ` ${vars.ageTurning}` : ""} birthday`
        : "{{eventName}}";
      voiceTemplate = [
        `Hello {{guestName}}, {{hostName}} warmly invites you to celebrate ${personPart} on {{eventDate}} at {{eventTime}}.`,
        `The celebration will take place at {{venueName}}, {{venueAddress}}.`,
        vars.theme ? `The theme is ${vars.theme}.` : "",
        vars.dressCode ? `Dress code is ${vars.dressCode}.` : "",
        "We would love to have you join us!",
      ]
        .filter(Boolean)
        .join(" ");

      whatsappLines = [
        `🎉 *Birthday Invitation: {{eventName}}*`,
        "",
        `Hello {{guestName}},`,
        `{{hostName}} warmly invites you to celebrate *${personPart}*!`,
        "",
        `📅 *Date:* {{eventDate}}`,
        `⏰ *Time:* {{eventTime}}`,
        `📍 *Venue:* {{venueName}}, {{venueAddress}}`,
        vars.theme ? `🎨 *Theme:* ${vars.theme}` : "",
        vars.dressCode ? `👗 *Dress Code:* ${vars.dressCode}` : "",
        vars.specialInstructions ? `📝 *Note:* ${vars.specialInstructions}` : "",
        "",
        "We would love to celebrate together with you! Please let us know if you can make it.",
      ];
      break;
    }

    case "wedding_ceremony": {
      const couple =
        vars.brideName && vars.groomName ? `${vars.brideName} & ${vars.groomName}` : "{{eventName}}";
      const host = vars.familyHostNames || "{{hostName}}";
      voiceTemplate = [
        `Namaste {{guestName}}, ${host} respectfully invite you to the wedding ceremony of ${couple} on {{eventDate}} at {{eventTime}}.`,
        `The ceremony will take place at {{venueName}}, {{venueAddress}}.`,
        vars.receptionVenue
          ? `Reception will follow at ${vars.receptionVenue}${vars.receptionDate ? ` on ${vars.receptionDate}` : ""}.`
          : "",
        "Your presence and blessings will make the occasion truly special.",
      ]
        .filter(Boolean)
        .join(" ");

      whatsappLines = [
        `💐 *Wedding Invitation: ${couple}*`,
        "",
        `Dear {{guestName}},`,
        `With the blessings of our elders, *${host}* cordially invite you to the wedding ceremony of *${couple}*.`,
        "",
        `📅 *Wedding Date:* {{eventDate}}`,
        `⏰ *Ceremony Time:* ${vars.ceremonyTime || "{{eventTime}}"}`,
        `📍 *Venue:* {{venueName}}, {{venueAddress}}`,
        vars.receptionVenue
          ? `🥂 *Reception:* ${vars.receptionVenue}${vars.receptionDate ? ` (${vars.receptionDate})` : ""}`
          : "",
        vars.dressCode ? `👘 *Dress Code:* ${vars.dressCode}` : "",
        vars.additionalFunctions ? `✨ *Other Functions:* ${vars.additionalFunctions}` : "",
        "",
        "We look forward to welcoming you and celebrating together!",
      ];
      break;
    }

    case "engagement_ceremony": {
      const couple =
        vars.brideToBeName && vars.groomToBeName
          ? `${vars.brideToBeName} & ${vars.groomToBeName}`
          : "{{eventName}}";
      const host = vars.familyHostNames || "{{hostName}}";
      voiceTemplate = [
        `Hello {{guestName}}, ${host} joyfully invite you to celebrate the engagement ceremony of ${couple} on {{eventDate}} at {{eventTime}}.`,
        `The celebration will be held at {{venueName}}, {{venueAddress}}.`,
        vars.dressCode ? `Dress code is ${vars.dressCode}.` : "",
        "We would be delighted to have you join us on this happy occasion!",
      ]
        .filter(Boolean)
        .join(" ");

      whatsappLines = [
        `💍 *Engagement Ceremony: ${couple}*`,
        "",
        `Dear {{guestName}},`,
        `*${host}* warmly invite you to celebrate the engagement ceremony of *${couple}*!`,
        "",
        `📅 *Date:* {{eventDate}}`,
        `⏰ *Ceremony Time:* ${vars.ceremonyTime || "{{eventTime}}"}`,
        `📍 *Venue:* {{venueName}}, {{venueAddress}}`,
        vars.dressCode ? `👗 *Dress Code:* ${vars.dressCode}` : "",
        vars.additionalInstructions ? `📝 *Details:* ${vars.additionalInstructions}` : "",
        "",
        "Join us as we celebrate the beginning of their new journey together!",
      ];
      break;
    }

    case "wedding_anniversary": {
      const couple = vars.coupleNames || "{{eventName}}";
      const milestone = vars.anniversaryNumber
        ? `${vars.anniversaryNumber} Wedding Anniversary`
        : "Wedding Anniversary";
      voiceTemplate = [
        `Hello {{guestName}}, {{hostName}} warmly invites you to celebrate the ${milestone} of ${couple} on {{eventDate}} at {{eventTime}}.`,
        `The celebration will take place at {{venueName}}, {{venueAddress}}.`,
        vars.celebrationType ? `It will be a ${vars.celebrationType}.` : "",
        "We would love to celebrate this milestone with you!",
      ]
        .filter(Boolean)
        .join(" ");

      whatsappLines = [
        `🥂 *${milestone}: ${couple}*`,
        "",
        `Dear {{guestName}},`,
        `{{hostName}} invites you to celebrate the *${milestone}* of *${couple}*!`,
        "",
        `📅 *Date:* {{eventDate}}`,
        `⏰ *Time:* {{eventTime}}`,
        `📍 *Venue:* {{venueName}}, {{venueAddress}}`,
        vars.celebrationType ? `🎊 *Celebration:* ${vars.celebrationType}` : "",
        vars.dressCode ? `👔 *Dress Code:* ${vars.dressCode}` : "",
        vars.specialMessage ? `💌 *Message:* ${vars.specialMessage}` : "",
        "",
        "Your presence will make this celebration unforgettable!",
      ];
      break;
    }

    case "baby_shower": {
      const parents = vars.parentsToBeNames;
      const heading = parents ? `Baby Shower (Godh Bharai) for ${parents}` : "{{eventName}}";
      voiceTemplate = [
        `Hello {{guestName}}, {{hostName}} warmly invites you to the ${heading} on {{eventDate}} at {{eventTime}}.`,
        `The celebration will take place at {{venueName}}, {{venueAddress}}.`,
        vars.theme ? `The theme is ${vars.theme}.` : "",
        "We would love to have your blessings and company!",
      ]
        .filter(Boolean)
        .join(" ");

      whatsappLines = [
        `🍼 *${heading}*`,
        "",
        `Dear {{guestName}},`,
        `{{hostName}} warmly invites you to join us for the *Baby Shower (Godh Bharai)*${parents ? ` celebrating *${parents}*` : ""}!`,
        "",
        `📅 *Date:* {{eventDate}}`,
        `⏰ *Time:* ${vars.ceremonyTime || "{{eventTime}}"}`,
        `📍 *Venue:* {{venueName}}, {{venueAddress}}`,
        vars.theme ? `🌸 *Theme:* ${vars.theme}` : "",
        vars.dressCode ? `👗 *Dress Code:* ${vars.dressCode}` : "",
        vars.giftPreferences ? `🎁 *Gift Note:* ${vars.giftPreferences}` : "",
        vars.specialInstructions ? `📝 *Note:* ${vars.specialInstructions}` : "",
        "",
        "We look forward to celebrating with your love and blessings!",
      ];
      break;
    }
  }

  const whatsappTemplate = whatsappLines.filter((line) => line !== undefined).join("\n");

  return {
    eventType: input.eventType,
    voiceInvitation: interpolateInvitationPlaceholders(voiceTemplate, vars),
    whatsappInvitation: interpolateInvitationPlaceholders(whatsappTemplate, vars),
    editableVoiceScript: buildEditableVoiceScript(input.eventType, input.eventSpecificData),
  };
}
