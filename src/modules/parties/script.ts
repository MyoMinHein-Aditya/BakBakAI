/** Turns occasion config into playable conversations. Both the pages and the voice API read this. */
import { CALL_LANGUAGES, OCCASIONS, type CallLanguage, type Localized, type Occasion } from "./occasions";

export interface DemoLine {
  who: "ai" | "guest";
  text: string;
}

export interface DemoNode {
  say: string[];
  choices?: Array<{ line: string; next: string }>;
  outcome?: string;
}

export interface DemoScenario {
  id: string;
  label: string;
  note: string;
  nodes: Record<string, DemoNode>;
  lines: Record<CallLanguage, Record<string, DemoLine>>;
}

export interface Demo {
  occasion: string;
  guest: string;
  scenarios: DemoScenario[];
}

/** Lines every invitation shares, in a casual and a formal register. */
const SHARED = {
  yes: ["हाँ, ज़रूर आएँगे।", "Yes, we'd love to.", "हो, नक्की येऊ."],
  no: ["माफ़ कीजिए, इस बार नहीं आ पाएँगे।", "Sorry, we can't make it this time.", "माफ करा, यावेळी येणं जमणार नाही."],
  askCount: ["बहुत अच्छा! आप सहित कुल कितने लोग आएँगे?", "Great! How many of you will come, including you?", "छान! तुमच्यासह एकूण किती जण येतील?"],
  count: ["हम दो लोग आएँगे।", "Two of us.", "आम्ही दोघे येऊ."],
  declined: ["कोई बात नहीं, बताने के लिए धन्यवाद। आपका दिन शुभ हो।", "No problem, thank you for letting us know. Have a lovely day.", "काही हरकत नाही, कळवल्याबद्दल धन्यवाद. तुमचा दिवस शुभ जावो."],
} satisfies Record<string, Localized>;

const SHARED_FORMAL: typeof SHARED = {
  ...SHARED,
  yes: ["जी, मैं उपस्थित रहूँगा।", "Yes, I will attend.", "होय, मी उपस्थित राहीन."],
  no: ["क्षमा करें, मैं नहीं आ सकूँगा।", "I'm sorry, I won't be able to attend.", "क्षमस्व, मला येता येणार नाही."],
  count: ["हम दो लोग आएँगे।", "Two of us will attend.", "आम्ही दोघे येऊ."],
};

function localize(entries: Record<string, [DemoLine["who"], Localized]>): DemoScenario["lines"] {
  const result = {} as DemoScenario["lines"];
  CALL_LANGUAGES.forEach((language, index) => {
    result[language] = Object.fromEntries(
      Object.entries(entries).map(([id, [who, text]]) => [id, { who, text: text[index]! }])
    );
  });
  return result;
}

export function buildDemo(occasion: Occasion): Demo {
  const shared = occasion.formal ? SHARED_FORMAL : SHARED;

  const invitations: DemoScenario[] = occasion.invitations.map((invite) => ({
    id: invite.id,
    label: invite.label,
    note: "Pick the guest's reply to steer the conversation.",
    nodes: {
      start: {
        say: ["open"],
        choices: [
          { line: "yes", next: "count" },
          { line: "question", next: "answer" },
          { line: "no", next: "declined" },
        ],
      },
      answer: {
        say: ["answer"],
        choices: [
          { line: "yes", next: "count" },
          { line: "no", next: "declined" },
        ],
      },
      count: { say: ["askCount"], choices: [{ line: "count", next: "done" }] },
      done: { say: ["confirm"], outcome: "Attending · 2 guests" },
      declined: { say: ["declined"], outcome: "Not attending" },
    },
    lines: localize({
      open: ["ai", invite.open],
      question: ["guest", invite.question],
      answer: ["ai", invite.answer],
      yes: ["guest", shared.yes],
      no: ["guest", shared.no],
      askCount: ["ai", shared.askCount],
      count: ["guest", shared.count],
      confirm: ["ai", invite.confirm],
      declined: ["ai", shared.declined],
    }),
  }));

  const extras: DemoScenario[] = occasion.extras.map((extra) => ({
    id: extra.id,
    label: extra.label,
    note: extra.note,
    nodes: {
      start: { say: ["ai"], choices: [{ line: "guest", next: "done" }] },
      done: { say: ["close"], outcome: extra.outcome },
    },
    lines: localize({
      ai: ["ai", extra.ai],
      guest: ["guest", extra.guest],
      close: ["ai", extra.close],
    }),
  }));

  return { occasion: occasion.slug, guest: occasion.guest, scenarios: [...invitations, ...extras] };
}

/** One greeting in each language Sarvam TTS speaks. */
export const LANGUAGE_GREETINGS = [
  { code: "hi-IN", name: "Hindi", native: "हिन्दी", text: "नमस्ते! हमारे उत्सव में आप आमंत्रित हैं। क्या आप आ पाएँगे?" },
  { code: "en-IN", name: "English", native: "English", text: "Hello! You are invited to our celebration. Will you be able to join us?" },
  { code: "gu-IN", name: "Gujarati", native: "ગુજરાતી", text: "નમસ્તે! અમારા ઉત્સવમાં તમને આમંત્રણ છે. શું તમે આવી શકશો?" },
  { code: "mr-IN", name: "Marathi", native: "मराठी", text: "नमस्कार! आमच्या उत्सवाचं तुम्हाला आमंत्रण आहे. तुम्ही येऊ शकाल का?" },
  { code: "bn-IN", name: "Bengali", native: "বাংলা", text: "নমস্কার! আমাদের উৎসবে আপনার নিমন্ত্রণ রইল। আপনি কি আসতে পারবেন?" },
  { code: "ta-IN", name: "Tamil", native: "தமிழ்", text: "வணக்கம்! எங்கள் விழாவிற்கு உங்களை அழைக்கிறோம். உங்களால் வர முடியுமா?" },
  { code: "te-IN", name: "Telugu", native: "తెలుగు", text: "నమస్కారం! మా వేడుకకు మిమ్మల్ని ఆహ్వానిస్తున్నాము. మీరు రాగలరా?" },
  { code: "pa-IN", name: "Punjabi", native: "ਪੰਜਾਬੀ", text: "ਸਤ ਸ੍ਰੀ ਅਕਾਲ! ਸਾਡੇ ਜਸ਼ਨ ਵਿੱਚ ਤੁਹਾਨੂੰ ਸੱਦਾ ਹੈ। ਕੀ ਤੁਸੀਂ ਆ ਸਕੋਗੇ?" },
  { code: "kn-IN", name: "Kannada", native: "ಕನ್ನಡ", text: "ನಮಸ್ಕಾರ! ನಮ್ಮ ಸಂಭ್ರಮಕ್ಕೆ ನಿಮಗೆ ಆಹ್ವಾನ. ನೀವು ಬರಲು ಸಾಧ್ಯವೇ?" },
  { code: "ml-IN", name: "Malayalam", native: "മലയാളം", text: "നമസ്കാരം! ഞങ്ങളുടെ ആഘോഷത്തിലേക്ക് നിങ്ങളെ ക്ഷണിക്കുന്നു. വരാൻ കഴിയുമോ?" },
  { code: "od-IN", name: "Odia", native: "ଓଡ଼ିଆ", text: "ନମସ୍କାର! ଆମ ଉତ୍ସବକୁ ଆପଣଙ୍କୁ ନିମନ୍ତ୍ରଣ। ଆପଣ ଆସିପାରିବେ କି?" },
] as const;

export interface SpokenLine {
  text: string;
  languageCode: string;
  voice: Occasion["voice"];
}

/**
 * Looks up one fixed demo line. Returns undefined for anything not in the config,
 * so the public voice endpoint can never be made to speak arbitrary text.
 */
export function findSpokenLine(
  occasionSlug: string,
  scenarioId: string,
  language: string,
  lineId: string
): SpokenLine | undefined {
  if (occasionSlug === "languages") {
    const greeting = LANGUAGE_GREETINGS.find((entry) => entry.code === language);
    if (!greeting || scenarioId !== "greeting" || lineId !== "hello") return undefined;
    return { text: greeting.text, languageCode: greeting.code, voice: "kavya_hi_conversational" };
  }

  const occasion = OCCASIONS.find((entry) => entry.slug === occasionSlug);
  if (!occasion) return undefined;
  const scenario = buildDemo(occasion).scenarios.find((entry) => entry.id === scenarioId);
  if (!scenario || !(CALL_LANGUAGES as readonly string[]).includes(language)) return undefined;
  const lines = scenario.lines[language as CallLanguage];
  if (!Object.hasOwn(lines, lineId)) return undefined;
  const line = lines[lineId]!;
  return {
    text: line.text,
    languageCode: language,
    voice: line.who === "ai" ? occasion.voice : occasion.guestVoice,
  };
}
