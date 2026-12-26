export const EVENT_CATEGORY_IDS = [
  "kitty-party",
  "griha-pravesh",
  "family-get-together",
  "college-reunion",
  "school-reunion",
  "birthday_party",
  "wedding_ceremony",
  "engagement_ceremony",
  "wedding_anniversary",
  "baby_shower",
  "company_program",
  "election_campaign",
  "religious_ceremony",
  "naming_ceremony",
  "retirement_farewell",
] as const;

export type EventCategoryId = (typeof EVENT_CATEGORY_IDS)[number];

export type AgentGender = "male" | "female";

export interface EventCategoryDefinition {
  id: EventCategoryId;
  displayName: string;
  sourceInRepo: "app_js_template" | "universal_agent_prompt" | "universal_engine_extension";
  mainEntityLabel: string;
  themeMeaning: string;
  purposeNounHindi: string;
  /** Builds the category-specific main invitation sentence (without birthday-only wording). */
  buildInvitationLead: (p: {
    mainEntity: string;
    eventName: string;
    extraDetails: Record<string, string>;
  }) => string;
  /** Short calling purpose phrase for Step 3 (Identity & Purpose). */
  buildPurposePhrase: (p: { mainEntity: string; eventName: string }) => string;
}

export const EVENT_CATEGORY_DEFINITIONS: Record<EventCategoryId, EventCategoryDefinition> = {
  "kitty-party": {
    id: "kitty-party",
    displayName: "Kitty Party",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Host / Group Name",
    themeMeaning: "Kitty party theme, games, and cuisine",
    purposeNounHindi: "किटी पार्टी",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ki kitty party`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ji ne aapko ${eventName} (kitty party) mein invite kiya hai.`,
  },
  "griha-pravesh": {
    id: "griha-pravesh",
    displayName: "Housewarming (Griha Pravesh)",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Family / Homeowner Name",
    themeMeaning: "Puja & housewarming theme",
    purposeNounHindi: "गृह प्रवेश समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke Griha Pravesh samaroh`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ji ke naye ghar ke ${eventName} (Griha Pravesh) puja aur bhojan mein aapko parivar sahit invite kiya gaya hai.`,
  },
  "family-get-together": {
    id: "family-get-together",
    displayName: "Family Get-together",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Family / Host Name",
    themeMeaning: "Family gathering theme",
    purposeNounHindi: "फ़ैमिली गेट-टुगेदर",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke family get-together`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ji ne poore parivar ke liye ${eventName} rakha hai aur aapko ismein shamil hone ke liye invite kiya hai.`,
  },
  "college-reunion": {
    id: "college-reunion",
    displayName: "College Reunion",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "College / Batch Name",
    themeMeaning: "Reunion theme / batch celebration",
    purposeNounHindi: "कॉलेज रीयूनियन",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke college reunion`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ke purane doston ke ${eventName} (college reunion) mein aapko invite kiya gaya hai.`,
  },
  "school-reunion": {
    id: "school-reunion",
    displayName: "School Reunion",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "School / Batch Name",
    themeMeaning: "School reunion theme",
    purposeNounHindi: "स्कूल रीयूनियन",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke school reunion`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ke bachpan ke doston ke ${eventName} (school reunion) mein aapko invite kiya gaya hai.`,
  },
  birthday_party: {
    id: "birthday_party",
    displayName: "Birthday Party",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Birthday Person's Name",
    themeMeaning: "Birthday celebration theme & dress code",
    purposeNounHindi: "जन्मदिन समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ji ke birthday celebration`,
    buildInvitationLead: ({ mainEntity, extraDetails }) => {
      const age = extraDetails.ageTurning ? ` (${extraDetails.ageTurning}th)` : "";
      return `${mainEntity} ji ka${age} birthday celebration hai.`;
    },
  },
  wedding_ceremony: {
    id: "wedding_ceremony",
    displayName: "Wedding Ceremony",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Bride & Groom / Family Host Names",
    themeMeaning: "Wedding decor, dress code, and functions",
    purposeNounHindi: "शुभ विवाह समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke shubh vivah samaroh`,
    buildInvitationLead: ({ mainEntity, eventName, extraDetails }) => {
      const pair =
        extraDetails.brideName && extraDetails.groomName
          ? `${extraDetails.brideName} aur ${extraDetails.groomName}`
          : mainEntity;
      return `${pair} ke ${eventName} (shubh vivah samaroh) mein aapko saparivar invite kiya gaya hai.`;
    },
  },
  engagement_ceremony: {
    id: "engagement_ceremony",
    displayName: "Engagement Ceremony",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Bride-to-be & Groom-to-be Names",
    themeMeaning: "Ring ceremony theme & dress code",
    purposeNounHindi: "सगाई समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke engagement ceremony`,
    buildInvitationLead: ({ mainEntity, eventName, extraDetails }) => {
      const pair =
        extraDetails.brideToBeName && extraDetails.groomToBeName
          ? `${extraDetails.brideToBeName} aur ${extraDetails.groomToBeName}`
          : mainEntity;
      return `${pair} ki ${eventName} (sagai samaroh) mein aapko invite kiya gaya hai.`;
    },
  },
  wedding_anniversary: {
    id: "wedding_anniversary",
    displayName: "Wedding Anniversary",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Couple's Names",
    themeMeaning: "Anniversary milestone theme & dress code",
    purposeNounHindi: "शादी की सालगिरह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ki wedding anniversary`,
    buildInvitationLead: ({ mainEntity, eventName, extraDetails }) => {
      const num = extraDetails.anniversaryNumber ? ` (${extraDetails.anniversaryNumber}th)` : "";
      return `${mainEntity} ji ki${num} ${eventName} celebration mein aapko invite kiya gaya hai.`;
    },
  },
  baby_shower: {
    id: "baby_shower",
    displayName: "Baby Shower (Godh Bharai)",
    sourceInRepo: "app_js_template",
    mainEntityLabel: "Parents-to-be / Mother-to-be Name(s)",
    themeMeaning: "Baby shower / Godh Bharai pastel theme & dress code",
    purposeNounHindi: "गोद भराई समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke baby shower (Godh Bharai) samaroh`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ji ke ${eventName} (Godh Bharai) samaroh mein aapke aashirwad ke liye aapko invite kiya gaya hai.`,
  },
  company_program: {
    id: "company_program",
    displayName: "Company Program",
    sourceInRepo: "universal_agent_prompt",
    mainEntityLabel: "Company / Program Name",
    themeMeaning: "Corporate program theme / agenda focus",
    purposeNounHindi: "कंपनी कार्यक्रम",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke company program`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ke ${eventName} (company program) mein aapko shamil hone ke liye invite kiya gaya hai.`,
  },
  election_campaign: {
    id: "election_campaign",
    displayName: "Election Campaign",
    sourceInRepo: "universal_engine_extension",
    mainEntityLabel: "Candidate / Campaign Purpose",
    themeMeaning: "Campaign rally / jan-sampark theme",
    purposeNounHindi: "चुनाव अभियान कार्यक्रम",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke election campaign karyakram`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ji ke ${eventName} (election campaign karyakram) mein aapki upasthiti ke liye aapko invite kiya gaya hai.`,
  },
  religious_ceremony: {
    id: "religious_ceremony",
    displayName: "Religious Ceremony (Puja / Satsang)",
    sourceInRepo: "universal_agent_prompt",
    mainEntityLabel: "Ceremony Host / Deity / Occasion",
    themeMeaning: "Traditional / spiritual ceremony theme",
    purposeNounHindi: "धार्मिक समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke dharmik samaroh`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ji ke ${eventName} (dharmik puja samaroh) mein prasad aur aashirwad ke liye aapko invite kiya gaya hai.`,
  },
  naming_ceremony: {
    id: "naming_ceremony",
    displayName: "Naming Ceremony (Naamkaran)",
    sourceInRepo: "universal_engine_extension",
    mainEntityLabel: "Parents / Baby Name",
    themeMeaning: "Naamkaran celebration theme",
    purposeNounHindi: "नामकरण समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ke naamkaran samaroh`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ke ${eventName} (naamkaran samaroh) mein aapko saparivar invite kiya gaya hai.`,
  },
  retirement_farewell: {
    id: "retirement_farewell",
    displayName: "Retirement / Farewell Celebration",
    sourceInRepo: "universal_engine_extension",
    mainEntityLabel: "Honoree Name",
    themeMeaning: "Farewell tribute theme",
    purposeNounHindi: "विदाई समारोह",
    buildPurposePhrase: ({ mainEntity }) => `${mainEntity} ji ke farewell samaroh`,
    buildInvitationLead: ({ mainEntity, eventName }) =>
      `${mainEntity} ji ke ${eventName} (retirement/farewell samaroh) mein aapko invite kiya gaya hai.`,
  },
};

export function resolveEventCategory(
  eventType?: string | null,
  eventName?: string | null,
  scriptTemplate?: string | null
): EventCategoryId {
  const direct = (eventType ?? "").trim().toLowerCase();
  if ((EVENT_CATEGORY_IDS as readonly string[]).includes(direct)) {
    return direct as EventCategoryId;
  }
  const combined = `${eventType ?? ""} ${eventName ?? ""} ${scriptTemplate ?? ""}`.toLowerCase();
  if (/baby.?shower|godh|गोद/.test(combined)) return "baby_shower";
  if (/election|chunav|rally|jan.?sampark|candidate|चुनाव/.test(combined)) return "election_campaign";
  if (/company|corporate|conference|summit|seminar|launch|townhall|office|meetup/.test(combined)) {
    return "company_program";
  }
  if (/naamkaran|naming/.test(combined)) return "naming_ceremony";
  if (/retire|farewell|vidai|विदाई/.test(combined)) return "retirement_farewell";
  if (/religious|puja|pooja|kirtan|havan|path|satsang|पूजा/.test(combined)) return "religious_ceremony";
  if (/engagement|sagai|ring|सगाई/.test(combined)) return "engagement_ceremony";
  if (/anniversary|jubilee|सालगिरह/.test(combined)) return "wedding_anniversary";
  if (/wedding|shaadi|vivah|nikah|शादी|विवाह/.test(combined)) return "wedding_ceremony";
  if (/griha|housewarming|house.?warming|pravesh|गृह/.test(combined)) return "griha-pravesh";
  if (/kitty/.test(combined)) return "kitty-party";
  if (/college/.test(combined)) return "college-reunion";
  if (/school/.test(combined)) return "school-reunion";
  if (/family|get-?together/.test(combined)) return "family-get-together";
  if (/birthday|bday|जन्मदिन/.test(combined)) return "birthday_party";
  return "family-get-together";
}

/**
 * Formats a Date into deterministic Hindi/Hinglish spoken date and time strings
 * without duplicated digits or malformed mixed formatting.
 */
export function formatDeterministicVoiceDateTime(
  date: Date | null,
  timezone = "Asia/Kolkata"
): { date: string; time: string } {
  if (!date || Number.isNaN(date.getTime())) return { date: "", time: "" };
  try {
    const parts = new Intl.DateTimeFormat("en-IN", {
      timeZone: timezone,
      weekday: "long",
      day: "numeric",
      month: "long",
      year: "numeric",
      hour: "numeric",
      minute: "2-digit",
      hour12: true,
    }).formatToParts(date);

    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? "";
    const weekday = get("weekday");
    const day = get("day");
    const month = get("month");
    const year = get("year");
    const hour = get("hour");
    const minute = get("minute");
    const dayPeriod = get("dayPeriod").toUpperCase();

    const formattedDate = [weekday ? `${weekday},` : "", day, month, year]
      .filter(Boolean)
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    const formattedTime =
      hour && minute ? `${hour}:${minute}${dayPeriod ? ` ${dayPeriod}` : ""}` : "";
    return { date: formattedDate, time: formattedTime };
  } catch {
    return { date: date.toISOString().slice(0, 10), time: date.toISOString().slice(11, 16) };
  }
}

export interface EventFactsSnapshot {
  eventName: string;
  categoryDisplayName: string;
  mainEntity: string | null;
  birthdayPersonName: string | null;
  ageTurning: string | null;
  organizerName: string | null;
  eventDate: string | null;
  startTime: string | null;
  venueName: string | null;
  venueAddress: string | null;
  eventTheme: string | null;
  dressCode: string | null;
  additionalDetails: string | null;
}

/**
 * Deterministically resolves direct recipient questions against validated event context
 * so ordinary questions (venue, date/time, birthday person, organizer, theme, menu)
 * never trigger RSVP_MAYBE or false "jaankari uplabdh nahi hai" fallbacks.
 */
export function resolveDirectEventQuestion(
  rawText: string,
  facts: EventFactsSnapshot,
  gender: AgentGender = "male"
): { matched: boolean; answerText: string; fieldAvailable: boolean } {
  const q = rawText.trim().toLowerCase();
  if (!q) return { matched: false, answerText: "", fieldAvailable: false };

  const answers: string[] = [];
  let anyAvailable = false;
  const isFemale = gender === "female";
  const callingVerb = isFemale ? "कॉल कर रही हूँ।" : "कॉल कर रहा हूँ।";

  // AI identity ("आप कौन बोल रहे हैं?" / "क्या आप AI हैं?")
  if (/kya\s*aap\s*ai|are\s*you\s*(an\s*)?ai|aap\s*kaun|kaun\s*bol|who\s*are\s*you|क्या\s*आप\s*ai|आप\s*कौन/i.test(q)) {
    answers.push(
      isFemale
        ? "जी हाँ, मैं BakBak की AI assistant हूँ।"
        : "जी हाँ, मैं BakBak का AI assistant हूँ।"
    );
    anyAvailable = true;
  }

  // Organizer / on whose behalf ("आप किसकी तरफ से कॉल कर रहे हो?" / "किसके behalf पर?")
  if (/kis\s*ki\s*taraf|kis\s*ke\s*behalf|behalf|who\s*are\s*you\s*calling\s*for|kisne\s*(bulaya|invite|bheja)|who\s*invited|organizer|किसकी\s*तरफ|किसके\s*behalf|किसने\s*(बुलाया|आमंत्रित)/i.test(q)) {
    const orgPhrase = facts.organizerName
      ? `${facts.organizerName} जी की ओर से`
      : "event organizer की ओर से";
    answers.push(`मैं ${orgPhrase} ${callingVerb}`);
    if (facts.organizerName) anyAvailable = true;
  }

  // Menu / food / parking (unavailable unless explicitly in additionalDetails)
  if (/menu|khana|food|dinner|lunch|snacks|मेनू|खाना/i.test(q)) {
    if (facts.additionalDetails && /menu|food|dinner|lunch|खाना/i.test(facts.additionalDetails)) {
      answers.push(facts.additionalDetails);
      anyAvailable = true;
    } else {
      answers.push("माफ कीजिए जी, फिलहाल मेरे पास menu की जानकारी उपलब्ध नहीं है।");
    }
  }

  // Venue / location / address
  if (/kahan|kaha|kidhar|venue|address|location|place|कहाँ|कहां|जगह|पता/i.test(q)) {
    if (facts.venueName) {
      const loc = facts.venueAddress ? `${facts.venueName}, ${facts.venueAddress}` : facts.venueName;
      answers.push(`यह आयोजन ${loc} में है।`);
      anyAvailable = true;
    } else {
      answers.push("माफ कीजिए जी, फिलहाल मेरे पास venue की जानकारी उपलब्ध नहीं है।");
    }
  }

  // Date / time
  if (/kab|date|time|timing|baje|kitne baje|कब|तारीख|समय|बजे/i.test(q)) {
    const timeSuffix = facts.startTime && /बजे\s*$/i.test(facts.startTime.trim()) ? "" : " पर";
    if (facts.eventDate && facts.startTime) {
      answers.push(`यह ${facts.eventDate} को ${facts.startTime}${timeSuffix} है।`);
      anyAvailable = true;
    } else if (facts.eventDate) {
      answers.push(`यह ${facts.eventDate} को है।`);
      anyAvailable = true;
    } else if (facts.startTime) {
      answers.push(`यह ${facts.startTime}${timeSuffix} है।`);
      anyAvailable = true;
    } else {
      answers.push("माफ कीजिए जी, फिलहाल मेरे पास तारीख और समय की जानकारी उपलब्ध नहीं है।");
    }
  }

  // Birthday person / main person
  if (/kiska\s+birthday|kis\s*ka\s+birthday|whose\s+birthday|kiske\s+liye|किसका\s*(बर्थडे|जन्मदिन)/i.test(q)) {
    const person = facts.birthdayPersonName ?? facts.mainEntity;
    if (person) {
      const age = facts.ageTurning ? ` (${facts.ageTurning}th)` : "";
      answers.push(`यह ${person} जी का${age} birthday celebration है।`);
      anyAvailable = true;
    } else {
      answers.push("माफ कीजिए जी, फिलहाल मेरे पास इसकी जानकारी उपलब्ध नहीं है।");
    }
  }

  // Theme / dress code
  if (/theme|dress\s*code|थीम|ड्रेस/i.test(q)) {
    if (/dress|ड्रेस/i.test(q)) {
      if (facts.dressCode) {
        answers.push(`इस इवेंट का dress code ${facts.dressCode} है।`);
        anyAvailable = true;
      } else if (facts.eventTheme) {
        answers.push(`इस इवेंट की थीम ${facts.eventTheme} है। आप चाहें तो उसी थीम के अनुसार तैयार होकर आ सकते हैं।`);
        anyAvailable = true;
      } else {
        answers.push("माफ कीजिए जी, फिलहाल मेरे पास dress code की जानकारी उपलब्ध नहीं है।");
      }
    } else if (facts.eventTheme) {
      answers.push(`इस इवेंट की थीम ${facts.eventTheme} है। आप चाहें तो उसी थीम के अनुसार तैयार होकर आ सकते हैं।`);
      anyAvailable = true;
    } else {
      answers.push("माफ कीजिए जी, फिलहाल मेरे पास थीम की जानकारी उपलब्ध नहीं है।");
    }
  }

  // Why called / which event
  if (/kisliye\s*(call|phone)|kaun\s*sa\s*event|kya\s*event|किसलिए\s*(कॉल|फोन)|कौन\s*सा\s*इवेंट/i.test(q)) {
    const subject = facts.birthdayPersonName
      ? `${facts.birthdayPersonName} जी के${facts.ageTurning ? ` ${facts.ageTurning}th` : ""} birthday celebration`
      : facts.eventName;
    const org = facts.organizerName ? `${facts.organizerName} जी की तरफ से ` : "";
    answers.push(`${org}${subject} के invitation के लिए आपको कॉल किया है।`);
    anyAvailable = true;
  }

  if (answers.length === 0) {
    return { matched: false, answerText: "", fieldAvailable: false };
  }
  return {
    matched: true,
    answerText: answers.join(" "),
    fieldAvailable: anyAvailable,
  };
}

export function normalizeAgentGender(gender?: string | null): AgentGender {
  return (gender ?? "").trim().toLowerCase() === "female" ? "female" : "male";
}

export function buildShortGreetingLine(recipientName?: string | null): string {
  const recipient = recipientName?.trim() ? `${recipientName.trim()} जी` : "जी";
  return `नमस्ते ${recipient}।`;
}

export function buildIdentityOnlyLine(input: {
  organizerName?: string | null;
  eventName?: string;
  gender: AgentGender;
}): string {
  const isFemale = input.gender === "female";
  const aiPhrase = isFemale
    ? "मैं BakBak की AI assistant बोल रही हूँ।"
    : "मैं BakBak का AI assistant बोल रहा हूँ।";
  const callingVerb = isFemale ? "कॉल कर रही हूँ।" : "कॉल कर रहा हूँ।";
  const orgPhrase = input.organizerName?.trim()
    ? `${input.organizerName.trim()} जी की ओर से`
    : "event organizer की ओर से";
  const eventLabel = input.eventName?.trim()
    ? `आपको ${input.eventName.trim()} में आमंत्रित करने के लिए`
    : "आपको";
  return `${aiPhrase} मैं ${orgPhrase} ${eventLabel} ${callingVerb}`;
}

/**
 * Builds the canonical outbound invitation opening line with BakBak AI identity,
 * guest name, organizer disclosure, and event purpose.
 */
export function buildCanonicalOpeningLine(input: {
  recipientName?: string | null;
  organizerName?: string | null;
  eventName?: string;
  gender: AgentGender;
}): string {
  const recipient = input.recipientName?.trim() ? `${input.recipientName.trim()} जी` : "जी";
  const isFemale = input.gender === "female";
  const aiPhrase = isFemale
    ? "मैं BakBak की AI assistant बोल रही हूँ।"
    : "मैं BakBak का AI assistant बोल रहा हूँ।";
  const callingVerb = isFemale ? "कॉल कर रही हूँ।" : "कॉल कर रहा हूँ।";
  const orgPhrase = input.organizerName?.trim()
    ? `${input.organizerName.trim()} जी की ओर से`
    : "event organizer की ओर से";
  const eventLabel = input.eventName?.trim() ? `आपको ${input.eventName.trim()} में आमंत्रित करने के लिए` : "आपको";
  return `नमस्ते ${recipient}। ${aiPhrase} मैं ${orgPhrase} ${eventLabel} ${callingVerb}`;
}

/**
 * Turn 2: Complete event invitation, date, time, venue, theme/dress code, and RSVP question in ONE message.
 */
export function buildTwoStageInvitationLine(input: {
  recipientName?: string | null;
  category: EventCategoryId;
  eventName: string;
  mainEntity: string;
  ageTurning?: number | string | null;
  eventDate?: string | null;
  startTime?: string | null;
  venueName?: string | null;
  venueAddress?: string | null;
  eventTheme?: string | null;
  dressCode?: string | null;
  customScript?: string | null;
  includeOptionalDetails?: boolean;
}): string {
  const includeOptional = input.includeOptionalDetails ?? true;
  const recipient = input.recipientName?.trim() ? `जी ${input.recipientName.trim()} जी,` : "जी,";
  const ageText =
    includeOptional &&
    input.ageTurning !== null &&
    input.ageTurning !== undefined &&
    String(input.ageTurning).trim() !== ""
      ? `${String(input.ageTurning).trim()}th `
      : "";
  const lead = input.customScript?.trim()
    ? `${recipient} ${input.customScript.trim()}`
    : input.category === "birthday_party"
      ? `${recipient} ${input.mainEntity.trim()} जी का ${ageText}${input.eventName.trim() || "Birthday Celebration"} है।`
      : `${recipient} ${input.eventName.trim()} है।`;

  const timeText = input.startTime?.trim()
    ? /बजे\s*$/i.test(input.startTime.trim())
      ? input.startTime.trim()
      : `${input.startTime.trim()} बजे`
    : "";
  const when =
    input.eventDate && timeText
      ? `${input.eventDate} को ${timeText}`
      : input.eventDate
        ? `${input.eventDate} को`
        : timeText
          ? timeText
          : "";
  const where = input.venueName
    ? `${input.venueName}${input.venueAddress ? `, ${input.venueAddress}` : ""} में`
    : "";
  const scheduleParts = [when, where].filter(Boolean).join(" ");
  const scheduleSentence = scheduleParts ? `यह ${scheduleParts} आयोजित किया गया है।` : "";
  const themeAndDressSentence = !includeOptional
    ? ""
    : input.eventTheme && input.dressCode
      ? `इसकी थीम ${input.eventTheme} है और ड्रेस कोड ${input.dressCode} है।`
      : input.eventTheme
        ? `इसकी थीम ${input.eventTheme} है।`
        : input.dressCode
          ? `इसका ड्रेस कोड ${input.dressCode} है।`
          : "";
  const rsvpQuestion =
    input.category === "birthday_party"
      ? "क्या आप इस celebration में आ पाएंगे?"
      : "क्या आप इस event में आ पाएंगे?";

  return [lead, scheduleSentence, themeAndDressSentence, rsvpQuestion]
    .filter(Boolean)
    .join(" ");
}

/**
 * Phase 2 Steps 1-3 + Phase 3 Male/Female:
 * Builds the exact opening greeting, AI identity, and organizer/purpose statement.
 */
export function buildGenderedOpeningAndPurpose(input: {
  recipientName?: string | null;
  organizerName?: string | null;
  category: EventCategoryId;
  mainEntity: string;
  eventName: string;
  ageTurning?: number | string | null;
  gender: AgentGender;
}): string {
  const recipient = input.recipientName?.trim() ? `${input.recipientName.trim()} ji` : "ji";
  const isFemale = input.gender === "female";
  const aiIdentity = isFemale
    ? "Main ek AI assistant bol rahi hoon."
    : "Main ek AI assistant bol raha hoon.";
  const callingVerb = isFemale ? "call kar rahi hoon." : "call kar raha hoon.";
  const orgPhrase = input.organizerName?.trim()
    ? `${input.organizerName.trim()} ji ki taraf se`
    : "event organizer ki taraf se";
  const purpose =
    input.category === "birthday_party" &&
    input.ageTurning !== null &&
    input.ageTurning !== undefined &&
    String(input.ageTurning).trim() !== ""
      ? `${input.mainEntity.trim()} ji ke ${String(input.ageTurning).trim()}th birthday celebration`
      : EVENT_CATEGORY_DEFINITIONS[input.category].buildPurposePhrase({
          mainEntity: input.mainEntity,
          eventName: input.eventName,
        });
  const inviteLine = `${purpose} ke liye aapko invite karne ke liye call kiya hai.`;
  const questionLine =
    input.category === "birthday_party"
      ? "Kya aap is celebration mein aa payenge?"
      : "Kya aap is event mein aa payenge?";
  return `Namaste ${recipient}. ${aiIdentity} Main ${orgPhrase} aapko ${callingVerb} ${inviteLine} ${questionLine}`;
}

/**
 * Phase 2 Step 5:
 * Builds the complete category-specific invitation delivered AFTER recipient acknowledgement.
 */
export function buildCompleteCategoryInvitation(input: {
  category: EventCategoryId;
  eventName: string;
  mainEntity: string;
  organizerName?: string | null;
  eventDate?: string | null;
  startTime?: string | null;
  venueName?: string | null;
  venueAddress?: string | null;
  eventTheme?: string | null;
  dressCode?: string | null;
  additionalDetails?: string | null;
  extraDetails?: Record<string, string>;
}): string {
  const def = EVENT_CATEGORY_DEFINITIONS[input.category];
  const lead = def.buildInvitationLead({
    mainEntity: input.mainEntity,
    eventName: input.eventName,
    extraDetails: input.extraDetails ?? {},
  });

  const when =
    input.eventDate && input.startTime
      ? `Ye ${input.eventDate} ko ${input.startTime} par`
      : input.eventDate
        ? `Ye ${input.eventDate} ko`
        : input.startTime
          ? `Ye ${input.startTime} par`
          : "";
  const where = input.venueName
    ? `${input.venueName}${input.venueAddress ? `, ${input.venueAddress}` : ""} mein organize kiya gaya hai.`
    : "";
  const scheduleSentence = [when, where].filter(Boolean).join(" ").trim();
  const themeSentence = input.eventTheme ? `Is event ki theme ${input.eventTheme} hai.` : "";
  const dressSentence = input.dressCode ? `Dress code ${input.dressCode} hai.` : "";
  const organizerSentence = input.organizerName?.trim()
    ? `${input.organizerName.trim()} ji ki taraf se aapko ismein invite kiya ja raha hai.`
    : "";
  const extraSentence = input.additionalDetails?.trim() || "";

  return [
    lead,
    scheduleSentence,
    themeSentence,
    dressSentence,
    organizerSentence,
    extraSentence,
    "Kya aap is event mein aa payenge?",
  ]
    .filter(Boolean)
    .join(" ");
}

export interface EventReadinessResult {
  ready: boolean;
  category: EventCategoryId;
  missingFields: string[];
}

/**
 * Phase 5: Strict data validation before starting an invitation call.
 * Never hallucinates or replaces missing mandatory fields.
 */
export function validateEventReadinessForInvitation(input: {
  organizerName?: string | null;
  eventCategory?: string | null;
  eventName?: string | null;
  mainEntity?: string | null;
  eventDate?: string | null;
  startTime?: string | null;
  venueName?: string | null;
  eventTheme?: string | null;
  scriptTemplate?: string | null;
}): EventReadinessResult {
  const category = resolveEventCategory(input.eventCategory, input.eventName, input.scriptTemplate);
  const missingFields: string[] = [];

  if (!input.organizerName?.trim()) missingFields.push("organizerName");
  if (!input.eventCategory?.trim() && !input.eventName?.trim()) missingFields.push("eventCategory");
  if (!input.mainEntity?.trim()) missingFields.push("mainPersonOrPurpose");
  if (!input.eventDate?.trim()) missingFields.push("eventDate");
  if (!input.startTime?.trim()) missingFields.push("startTime");
  if (!input.venueName?.trim()) missingFields.push("venueName");
  if (!input.eventTheme?.trim()) missingFields.push("eventTheme");

  return {
    ready: missingFields.length === 0,
    category,
    missingFields,
  };
}
