/**
 * Single source of truth for the public occasion pages and their voice demos.
 * To add an occasion: add one entry to OCCASIONS and one illustration in art.ts.
 */
import type { ApprovedVoiceId } from "@/modules/voice/tts-compatibility";

/** Languages the product's call setup offers today. Full demo conversations use these. */
export const CALL_LANGUAGES = ["hi-IN", "en-IN", "mr-IN"] as const;
export type CallLanguage = (typeof CALL_LANGUAGES)[number];

/** A line written in every call language: [Hindi, English, Marathi]. */
export type Localized = readonly [hi: string, en: string, mr: string];

export interface ExtraScript {
  id: string;
  label: string;
  note: string;
  ai: Localized;
  guest: Localized;
  close: Localized;
  outcome: string;
}

export interface Invitation {
  id: string;
  label: string;
  open: Localized;
  question: Localized;
  answer: Localized;
  confirm: Localized;
}

export interface Occasion {
  slug: string;
  name: string;
  blurb: string;
  preview: string;
  /** Two lines: the second is set in italic accent, like the landing hero. */
  headline: readonly [string, string];
  /** Sample invite card: host or honouree, occasion, when, where. */
  card: readonly [title: string, event: string, when: string, where: string];
  intro: string;
  cta: string;
  guest: string;
  voice: ApprovedVoiceId;
  guestVoice: ApprovedVoiceId;
  formal?: boolean;
  featured?: boolean;
  capabilities: ReadonlyArray<readonly [title: string, detail: string]>;
  invitations: readonly Invitation[];
  extras: readonly ExtraScript[];
}

const SAMPLE_SCRIPT =
  "Sample script. You set this up as its own call, with your own wording.";

export const OCCASIONS: readonly Occasion[] = [
  {
    slug: "birthday",
    name: "Birthday Parties",
    blurb: "Invite friends, answer questions and get a headcount before you order the cake.",
    preview: "“Can you come on Saturday?”",
    headline: ["Blow out candles,", "not your phone battery."],
    card: ["Aditya turns 25", "Birthday dinner", "Sat, 7 PM", "Lotus Garden"],
    intro:
      "BakBak.ai calls your friends and family, tells them when and where, answers their questions and counts who is coming.",
    cta: "Hear a birthday invite",
    guest: "Priya",
    voice: "kavya_hi_conversational",
    guestVoice: "simran_enhi_customer",
    featured: true,
    capabilities: [
      ["AI voice invitations", "A cheerful call that names the birthday person, the day and the place."],
      ["RSVP and headcount", "Yes, no or maybe, plus how many are coming."],
      ["Venue and time questions", "Answers only from the details you entered."],
      ["Reminder and greeting calls", "Run them as separate calls with your own script."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। आदित्य के जन्मदिन समारोह में आपको आमंत्रित करने के लिए फ़ोन किया है। क्या आप इस शनिवार को आ पाएँगी?",
          "Hi! I'm BakBak.ai's AI assistant, calling to invite you to Aditya's birthday celebration. Can you make it this Saturday?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आदित्यच्या वाढदिवसाचं आमंत्रण देण्यासाठी फोन केला आहे. या शनिवारी तुम्ही येऊ शकाल का?",
        ],
        question: ["अच्छा! कितने बजे और कहाँ आना है?", "Lovely! What time, and where?", "अरे वा! किती वाजता आणि कुठे यायचं?"],
        answer: [
          "शनिवार शाम सात बजे, लोटस गार्डन में। तो क्या आप आ पाएँगी?",
          "Saturday at 7 in the evening, at Lotus Garden. Will you join us?",
          "शनिवारी संध्याकाळी सात वाजता, लोटस गार्डनमध्ये. मग तुम्ही येणार ना?",
        ],
        confirm: [
          "बहुत बढ़िया! आपका नाम सूची में जुड़ गया है। शनिवार को मिलते हैं!",
          "Wonderful! You're on the list. See you on Saturday!",
          "छान! तुमचं नाव यादीत जोडलं आहे. शनिवारी भेटू!",
        ],
      },
    ],
    extras: [
      {
        id: "reminder",
        label: "Reminder call",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। याद दिला दें, आज शाम सात बजे आदित्य का जन्मदिन है, लोटस गार्डन में।",
          "Hi, this is BakBak.ai's AI assistant. A quick reminder: Aditya's birthday is this evening at 7, at Lotus Garden.",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आठवण करून देतो, आज संध्याकाळी सात वाजता लोटस गार्डनमध्ये आदित्यचा वाढदिवस आहे.",
        ],
        guest: ["हाँ, याद है। हम पहुँच जाएँगे।", "Yes, I remember. We'll be there.", "हो, लक्षात आहे. आम्ही पोहोचू."],
        close: ["बहुत अच्छा, शाम को मिलते हैं!", "Great, see you this evening!", "छान, संध्याकाळी भेटू!"],
        outcome: "Reminder delivered",
      },
      {
        id: "greeting",
        label: "Birthday greeting",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्ते रोहन! मैं BakBak.ai का एआई सहायक हूँ। प्रिया की ओर से आपको जन्मदिन की हार्दिक शुभकामनाएँ!",
          "Hi Rohan! This is BakBak.ai's AI assistant. Priya wishes you a very happy birthday!",
          "नमस्कार रोहन! मी BakBak.ai चा एआय सहाय्यक आहे. प्रियाकडून तुम्हाला वाढदिवसाच्या हार्दिक शुभेच्छा!",
        ],
        guest: ["अरे वाह, बहुत धन्यवाद!", "Oh wow, thank you so much!", "अरे वा, खूप धन्यवाद!"],
        close: ["आपका दिन बहुत सुंदर हो!", "Have a wonderful day!", "तुमचा दिवस आनंदात जावो!"],
        outcome: "Greeting delivered",
      },
    ],
  },
  {
    slug: "wedding",
    name: "Weddings",
    blurb: "Call every relative, share each function's timing and track the shaadi headcount.",
    preview: "“Which function will you attend?”",
    headline: ["Five hundred guests.", "Zero calls on your list."],
    card: ["Ananya & Rohan", "Wedding celebrations", "Sun, 11 AM", "Royal Palace"],
    intro:
      "From haldi to reception, BakBak.ai invites your guests respectfully, explains the schedule and venue, and records who is coming.",
    cta: "Hear a wedding invite",
    guest: "Sharma ji",
    voice: "ritu_hi_customer",
    guestVoice: "kabir_hi_conversational",
    featured: true,
    capabilities: [
      ["Wedding invitation calls", "A respectful call on behalf of both families."],
      ["Guest confirmations", "Who is coming and how many from each household."],
      ["Schedule and venue questions", "Shares the functions, timings and address you entered."],
      ["Function reminders", "Run a separate call before each function with its own script."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्कार! मैं BakBak.ai का एआई सहायक हूँ और वर्मा परिवार की ओर से फ़ोन कर रहा हूँ। अनन्या और रोहन के शुभ विवाह में आप सपरिवार आमंत्रित हैं। क्या आप पधार पाएँगे?",
          "Namaste! I'm BakBak.ai's AI assistant, calling for the Verma family. You and your family are warmly invited to Ananya and Rohan's wedding. Will you be able to join?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे आणि वर्मा कुटुंबाच्या वतीने बोलत आहे. अनन्या आणि रोहन यांच्या शुभ विवाहाचं आपल्याला सहकुटुंब आमंत्रण आहे. आपण येऊ शकाल का?",
        ],
        question: ["कार्यक्रम का समय और स्थान बताइए?", "What is the schedule, and where is it?", "कार्यक्रमाची वेळ आणि ठिकाण सांगाल का?"],
        answer: [
          "शुक्रवार शाम को संगीत, और रविवार सुबह ग्यारह बजे विवाह, दोनों रॉयल पैलेस, पुणे में। क्या आप पधारेंगे?",
          "The sangeet is Friday evening and the wedding is Sunday at 11 in the morning, both at Royal Palace, Pune. Will you come?",
          "शुक्रवारी संध्याकाळी संगीत आणि रविवारी सकाळी अकरा वाजता विवाह, दोन्ही रॉयल पॅलेस, पुणे इथे. आपण येणार ना?",
        ],
        confirm: [
          "बहुत-बहुत धन्यवाद! वर्मा परिवार को आपका इंतज़ार रहेगा।",
          "Thank you so much! The Verma family looks forward to having you.",
          "खूप खूप धन्यवाद! वर्मा कुटुंब आपली वाट पाहील.",
        ],
      },
    ],
    extras: [
      {
        id: "reminder",
        label: "Sangeet reminder",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्कार! मैं BakBak.ai का एआई सहायक हूँ। याद दिला दें, आज शाम सात बजे रॉयल पैलेस में अनन्या और रोहन का संगीत है।",
          "Namaste, this is BakBak.ai's AI assistant. A reminder that Ananya and Rohan's sangeet is this evening at 7, at Royal Palace.",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आठवण करून देतो, आज संध्याकाळी सात वाजता रॉयल पॅलेसमध्ये अनन्या आणि रोहन यांचा संगीत आहे.",
        ],
        guest: ["जी, हम समय पर पहुँच जाएँगे।", "Yes, we'll be on time.", "हो, आम्ही वेळेवर येऊ."],
        close: ["धन्यवाद, शाम को मिलते हैं।", "Thank you, see you this evening.", "धन्यवाद, संध्याकाळी भेटू."],
        outcome: "Reminder delivered",
      },
    ],
  },
  {
    slug: "anniversary",
    name: "Anniversary Parties",
    blurb: "Gather the people who were there from the start.",
    preview: "“Twenty-five years. Will you celebrate?”",
    headline: ["Twenty-five years", "deserve a full room."],
    card: ["Sunita & Rajesh", "Silver anniversary", "Sun, 7 PM", "The Oak Hall"],
    intro:
      "BakBak.ai sends a warm, personal invitation by voice, confirms each guest and reminds them of the evening.",
    cta: "Hear an anniversary invite",
    guest: "Meera",
    voice: "ishita_enhi_companion",
    guestVoice: "simran_enhi_customer",
    capabilities: [
      ["Personal invitations", "Names the couple and the milestone."],
      ["Guest confirmations", "A clear yes, no or maybe for each guest."],
      ["Event information", "Time, venue and dress code from your details."],
      ["Reminder calls", "A second call with your own wording."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। सुनीता और राजेश की पच्चीसवीं सालगिरह के समारोह में आप आमंत्रित हैं। क्या आप आ पाएँगी?",
          "Hello! I'm BakBak.ai's AI assistant. You're invited to celebrate Sunita and Rajesh's 25th wedding anniversary. Can you join them?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. सुनीता आणि राजेश यांच्या लग्नाच्या पंचविसाव्या वाढदिवसाचं तुम्हाला आमंत्रण आहे. तुम्ही येऊ शकाल का?",
        ],
        question: ["कोई ड्रेस कोड है क्या?", "Is there a dress code?", "काही ड्रेस कोड आहे का?"],
        answer: [
          "जी, सिल्वर या सफ़ेद रंग के कपड़े। कार्यक्रम रविवार शाम सात बजे, द ओक हॉल में है। क्या आप आएँगी?",
          "Yes, silver or white. It's on Sunday at 7 in the evening at The Oak Hall. Will you come?",
          "हो, चंदेरी किंवा पांढरे कपडे. कार्यक्रम रविवारी संध्याकाळी सात वाजता, द ओक हॉलमध्ये आहे. तुम्ही येणार ना?",
        ],
        confirm: [
          "बहुत सुंदर! सुनीता जी और राजेश जी को बहुत ख़ुशी होगी।",
          "Lovely! Sunita and Rajesh will be so happy.",
          "खूप छान! सुनीता आणि राजेश यांना खूप आनंद होईल.",
        ],
      },
    ],
    extras: [
      {
        id: "reminder",
        label: "Reminder call",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। याद दिला दें, कल शाम सात बजे सुनीता और राजेश की सालगिरह है, द ओक हॉल में।",
          "Hello, this is BakBak.ai's AI assistant. A reminder that Sunita and Rajesh's anniversary dinner is tomorrow at 7, at The Oak Hall.",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आठवण करून देतो, उद्या संध्याकाळी सात वाजता द ओक हॉलमध्ये सुनीता आणि राजेश यांचा कार्यक्रम आहे.",
        ],
        guest: ["धन्यवाद, मैं ज़रूर आऊँगी।", "Thanks, I'll definitely be there.", "धन्यवाद, मी नक्की येईन."],
        close: ["बहुत अच्छा, कल मिलते हैं।", "Wonderful, see you tomorrow.", "छान, उद्या भेटू."],
        outcome: "Reminder delivered",
      },
    ],
  },
  {
    slug: "family-gathering",
    name: "Family Gatherings",
    blurb: "Reunite every branch of the family without a week of phone calls.",
    preview: "“The whole family is meeting. Coming?”",
    headline: ["Everyone under", "one roof again."],
    card: ["The Gupta family", "Family reunion", "Sun, 11 AM", "Gupta farmhouse"],
    intro:
      "BakBak.ai calls each household, shares the gathering details in a familiar language and confirms how many will come.",
    cta: "Hear a family invite",
    guest: "Kamla ji",
    voice: "kavya_hi_conversational",
    guestVoice: "ritu_hi_customer",
    featured: true,
    capabilities: [
      ["Reunion invitations", "Calls elders and cousins alike, no app needed."],
      ["Attendance confirmations", "Counts people per household."],
      ["Gathering details", "Shares the day, place and lunch timing."],
      ["Reminder calls", "A gentle second call with your own script."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। गुप्ता परिवार का मिलन समारोह रखा गया है और आपको बुलाया गया है। क्या आप परिवार के साथ आ पाएँगी?",
          "Namaste! I'm BakBak.ai's AI assistant. The Gupta family reunion is coming up and you're invited. Can you come with your family?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. गुप्ता कुटुंबाचा स्नेहमेळावा आहे आणि तुम्हाला आमंत्रण आहे. तुम्ही कुटुंबासह येऊ शकाल का?",
        ],
        question: ["खाने का इंतज़ाम रहेगा?", "Will there be lunch?", "जेवणाची सोय आहे का?"],
        answer: [
          "जी, दोपहर एक बजे भोजन है। मिलन रविवार को सुबह ग्यारह बजे से गुप्ता फार्म हाउस में है। क्या आप आएँगी?",
          "Yes, lunch is at 1. We meet on Sunday from 11 in the morning at the Gupta farmhouse. Will you come?",
          "हो, दुपारी एक वाजता जेवण आहे. रविवारी सकाळी अकरापासून गुप्ता फार्म हाऊसवर भेटायचं आहे. तुम्ही येणार ना?",
        ],
        confirm: [
          "बहुत अच्छा! सबको आपसे मिलकर ख़ुशी होगी।",
          "That's great! Everyone will be so glad to see you.",
          "फार छान! तुम्हाला भेटून सगळ्यांना आनंद होईल.",
        ],
      },
    ],
    extras: [
      {
        id: "reminder",
        label: "Reminder call",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। याद दिला दें, कल सुबह ग्यारह बजे से गुप्ता फार्म हाउस में पारिवारिक मिलन है।",
          "Namaste, this is BakBak.ai's AI assistant. A reminder that the family reunion starts tomorrow at 11, at the Gupta farmhouse.",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आठवण करून देतो, उद्या सकाळी अकरापासून गुप्ता फार्म हाऊसवर स्नेहमेळावा आहे.",
        ],
        guest: ["हाँ बेटा, हम आ जाएँगे।", "Yes dear, we'll be there.", "हो बाळा, आम्ही येऊ."],
        close: ["धन्यवाद, कल मिलते हैं।", "Thank you, see you tomorrow.", "धन्यवाद, उद्या भेटू."],
        outcome: "Reminder delivered",
      },
    ],
  },
  {
    slug: "house-party",
    name: "House Parties",
    blurb: "Lock the guest list before the snacks run out.",
    preview: "“Friday night, my place. In?”",
    headline: ["Friday night,", "sorted in one tap."],
    card: ["Neha's place", "House party", "Fri, 8 PM", "12 Palm Residency"],
    intro:
      "BakBak.ai rings your friends, shares the address and time, answers the usual questions and tells you who is in.",
    cta: "Hear a house party call",
    guest: "Karan",
    voice: "shubh_enhi_ads",
    guestVoice: "rahul_hi_conversational",
    capabilities: [
      ["Quick invitations", "A short, casual call in your language."],
      ["Guest confirmations", "See who is in and who is bringing company."],
      ["Location and timing", "Shares the address and start time."],
      ["Common questions", "Answers parking, food and dress code from your notes."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "हैलो करन! मैं BakBak.ai का एआई सहायक हूँ। नेहा के घर इस शुक्रवार को पार्टी है। आ रहे हो?",
          "Hey Karan! I'm BakBak.ai's AI assistant. Neha's throwing a house party this Friday. Are you in?",
          "हाय करन! मी BakBak.ai चा एआय सहाय्यक आहे. या शुक्रवारी नेहाच्या घरी पार्टी आहे. येतोस का?",
        ],
        question: ["पता क्या है, और पार्किंग मिलेगी?", "What's the address, and is there parking?", "पत्ता काय आहे, आणि पार्किंग आहे का?"],
        answer: [
          "बारह, पाम रेज़िडेंसी, रात आठ बजे से। पार्किंग गेट के अंदर है। तो आ रहे हो?",
          "12 Palm Residency, from 8 in the evening. Parking is inside the gate. So, are you in?",
          "बारा, पाम रेसिडेन्सी, रात्री आठपासून. पार्किंग गेटच्या आत आहे. मग येतोस ना?",
        ],
        confirm: ["ज़बरदस्त! शुक्रवार को मिलते हैं।", "Awesome! See you Friday.", "भारी! शुक्रवारी भेटू."],
      },
    ],
    extras: [],
  },
  {
    slug: "baby-shower",
    name: "Baby Showers",
    blurb: "A gentle invitation while you rest your feet.",
    preview: "“Come bless the mum-to-be.”",
    headline: ["Little arrival,", "big welcome."],
    card: ["Pooja", "Baby shower", "Sat, 12 PM", "Green Park"],
    intro:
      "BakBak.ai invites your circle softly and personally, collects RSVPs and reminds them before the day.",
    cta: "Hear a baby shower invite",
    guest: "Anjali",
    voice: "ishita_enhi_companion",
    guestVoice: "kavya_hi_conversational",
    capabilities: [
      ["Personal invitations", "Names the parents-to-be and the ceremony."],
      ["Guest RSVP", "Records who will attend."],
      ["Event details", "Time, venue and theme from your notes."],
      ["Reminder calls", "A second call with your own wording."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। पूजा की गोद भराई में आपको प्यार से बुलाया गया है। क्या आप आ पाएँगी?",
          "Hello! I'm BakBak.ai's AI assistant. You're lovingly invited to Pooja's baby shower. Will you be able to come?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. पूजाच्या डोहाळे जेवणाचं तुम्हाला प्रेमाचं आमंत्रण आहे. तुम्ही येऊ शकाल का?",
        ],
        question: ["कब और कहाँ है?", "When and where is it?", "कधी आणि कुठे आहे?"],
        answer: [
          "शनिवार दोपहर बारह बजे, पूजा के मायके, ग्रीन पार्क में। क्या आप आएँगी?",
          "Saturday at noon, at Pooja's parents' home in Green Park. Will you come?",
          "शनिवारी दुपारी बारा वाजता, ग्रीन पार्कमध्ये पूजाच्या माहेरी. तुम्ही येणार ना?",
        ],
        confirm: [
          "बहुत ख़ुशी हुई! आपका आशीर्वाद ज़रूर चाहिए।",
          "So happy to hear that! Your blessings mean a lot.",
          "खूप आनंद झाला! तुमचे आशीर्वाद हवेतच.",
        ],
      },
    ],
    extras: [
      {
        id: "reminder",
        label: "Reminder call",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। याद दिला दें, कल दोपहर बारह बजे पूजा की गोद भराई है, ग्रीन पार्क में।",
          "Hello, this is BakBak.ai's AI assistant. A reminder that Pooja's baby shower is tomorrow at noon, in Green Park.",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आठवण करून देतो, उद्या दुपारी बारा वाजता ग्रीन पार्कमध्ये पूजाचं डोहाळे जेवण आहे.",
        ],
        guest: ["हाँ, मैं आ रही हूँ।", "Yes, I'm coming.", "हो, मी येते आहे."],
        close: ["बहुत अच्छा, कल मिलते हैं।", "Lovely, see you tomorrow.", "छान, उद्या भेटू."],
        outcome: "Reminder delivered",
      },
    ],
  },
  {
    slug: "engagement",
    name: "Engagement Parties",
    blurb: "Share the good news and collect the yeses.",
    preview: "“We're getting engaged. Join us.”",
    headline: ["They said yes.", "Now collect everyone else's."],
    card: ["Isha & Vivek", "Engagement ceremony", "Sun, 6 PM", "Hotel Grand View"],
    intro:
      "BakBak.ai announces the engagement by phone, shares the venue, confirms guests and sends a reminder.",
    cta: "Hear an engagement invite",
    guest: "Sneha",
    voice: "simran_enhi_customer",
    guestVoice: "kavya_hi_conversational",
    capabilities: [
      ["Engagement invitations", "Announces the couple and the ceremony."],
      ["Guest confirmations", "Collects RSVPs and headcount."],
      ["Venue information", "Answers where and when."],
      ["Event reminders", "A follow-up call with your own script."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। ख़ुशख़बरी है, ईशा और विवेक की सगाई है और आप आमंत्रित हैं। क्या आप आ पाएँगी?",
          "Hi! I'm BakBak.ai's AI assistant with happy news: Isha and Vivek are getting engaged, and you're invited. Can you make it?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आनंदाची बातमी, ईशा आणि विवेकचा साखरपुडा आहे आणि तुम्हाला आमंत्रण आहे. तुम्ही येऊ शकाल का?",
        ],
        question: ["वाह! जगह कौन सी है?", "Wow! Where is it?", "वा! ठिकाण कोणतं आहे?"],
        answer: [
          "होटल ग्रैंड व्यू, इंदौर, रविवार शाम छह बजे। क्या आप आएँगी?",
          "Hotel Grand View, Indore, on Sunday at 6 in the evening. Will you be there?",
          "हॉटेल ग्रँड व्ह्यू, इंदूर, रविवारी संध्याकाळी सहा वाजता. तुम्ही येणार ना?",
        ],
        confirm: ["बहुत बढ़िया! रविवार को मिलते हैं।", "Brilliant! See you on Sunday.", "छान! रविवारी भेटू."],
      },
    ],
    extras: [
      {
        id: "reminder",
        label: "Reminder call",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। याद दिला दें, आज शाम छह बजे होटल ग्रैंड व्यू में ईशा और विवेक की सगाई है।",
          "Hi, this is BakBak.ai's AI assistant. A reminder that Isha and Vivek's engagement is today at 6, at Hotel Grand View.",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आठवण करून देतो, आज संध्याकाळी सहा वाजता हॉटेल ग्रँड व्ह्यूमध्ये ईशा आणि विवेकचा साखरपुडा आहे.",
        ],
        guest: ["हाँ, निकल रही हूँ।", "Yes, I'm on my way.", "हो, निघतेच आहे."],
        close: ["बहुत अच्छा, वहीं मिलते हैं।", "Great, see you there.", "छान, तिथेच भेटू."],
        outcome: "Reminder delivered",
      },
    ],
  },
  {
    slug: "festivals",
    name: "Festivals & Celebrations",
    blurb: "Diwali dinners, Holi mornings and Navratri nights, all invited.",
    preview: "“Diwali at our place?”",
    headline: ["Light the diyas.", "We'll ring the guests."],
    card: ["The Mehtas", "Diwali dinner", "Sat, 7:30 PM", "Mehta home"],
    intro:
      "Whether it is Diwali, Holi or Navratri, BakBak.ai calls your people with a festive greeting, the plan and a simple RSVP.",
    cta: "Hear a festival invite",
    guest: "Ravi",
    voice: "shubh_enhi_ads",
    guestVoice: "aayan_hi_conversational",
    capabilities: [
      ["Diwali and Holi invitations", "A festive greeting with your plan."],
      ["Navratri event information", "Shares nights, timings and dress theme."],
      ["RSVP collection", "Knows how many plates and passes you need."],
      ["Gathering reminders", "A reminder call with your own script."],
    ],
    invitations: [
      {
        id: "diwali",
        label: "Diwali",
        open: [
          "शुभ दीपावली! मैं BakBak.ai का एआई सहायक हूँ। मेहता परिवार ने दिवाली के भोज पर आपको बुलाया है। क्या आप आ पाएँगे?",
          "Happy Diwali! I'm BakBak.ai's AI assistant. The Mehta family has invited you to their Diwali dinner. Can you come?",
          "शुभ दीपावली! मी BakBak.ai चा एआय सहाय्यक आहे. मेहता कुटुंबाने तुम्हाला दिवाळीच्या फराळाला बोलावलं आहे. तुम्ही येऊ शकाल का?",
        ],
        question: ["कितने बजे पहुँचना है?", "What time should we arrive?", "किती वाजता यायचं?"],
        answer: [
          "शाम साढ़े सात बजे, मेहता निवास पर। क्या आप आएँगे?",
          "At 7:30 in the evening, at the Mehta home. Will you come?",
          "संध्याकाळी साडेसात वाजता, मेहता निवासस्थानी. तुम्ही येणार ना?",
        ],
        confirm: ["धन्यवाद! आपको और परिवार को दीपावली की शुभकामनाएँ।", "Thank you! Wishing your family a bright Diwali.", "धन्यवाद! तुम्हाला आणि कुटुंबाला दिवाळीच्या शुभेच्छा."],
      },
      {
        id: "holi",
        label: "Holi",
        open: [
          "होली मुबारक! मैं BakBak.ai का एआई सहायक हूँ। शर्मा जी की होली पार्टी में आप आमंत्रित हैं। क्या आप रंग खेलने आएँगे?",
          "Happy Holi! I'm BakBak.ai's AI assistant. You're invited to the Sharmas' Holi party. Will you come and play?",
          "होळीच्या शुभेच्छा! मी BakBak.ai चा एआय सहाय्यक आहे. शर्मा यांच्या रंगपंचमी पार्टीचं तुम्हाला आमंत्रण आहे. तुम्ही येणार का?",
        ],
        question: ["क्या कुछ साथ लाना है?", "Should I bring anything?", "काही सोबत आणायचं आहे का?"],
        answer: [
          "बस पुराने कपड़े पहनकर आइए, रंग और ठंडाई वहीं मिलेगी। सुबह दस बजे, सोसाइटी लॉन में। आएँगे न?",
          "Just wear old clothes. Colours and thandai are there. 10 in the morning on the society lawn. Will you come?",
          "फक्त जुने कपडे घालून या, रंग आणि थंडाई तिथेच मिळेल. सकाळी दहा वाजता, सोसायटीच्या लॉनवर. येणार ना?",
        ],
        confirm: ["बहुत बढ़िया! रंगों के साथ मिलते हैं।", "Superb! See you amid the colours.", "मस्त! रंगात भेटू."],
      },
      {
        id: "navratri",
        label: "Navratri",
        open: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। हमारी सोसाइटी की नवरात्रि गरबा रात में आप आमंत्रित हैं। क्या आप आ पाएँगे?",
          "Namaste! I'm BakBak.ai's AI assistant. You're invited to our society's Navratri garba night. Can you join?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आमच्या सोसायटीच्या नवरात्री गरबा रात्रीचं तुम्हाला आमंत्रण आहे. तुम्ही येऊ शकाल का?",
        ],
        question: ["ड्रेस और समय क्या है?", "What's the dress code and time?", "पोशाख आणि वेळ काय आहे?"],
        answer: [
          "पारंपरिक पोशाक, रात आठ बजे से, क्लब हाउस मैदान में। क्या आप आएँगे?",
          "Traditional wear, from 8 in the evening, on the clubhouse ground. Will you come?",
          "पारंपरिक पोशाख, रात्री आठपासून, क्लब हाऊस मैदानावर. तुम्ही येणार ना?",
        ],
        confirm: ["बहुत अच्छा! गरबे में मिलते हैं।", "Wonderful! See you at the garba.", "छान! गरब्यात भेटू."],
      },
    ],
    extras: [
      {
        id: "reminder",
        label: "Reminder call",
        note: SAMPLE_SCRIPT,
        ai: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। याद दिला दें, आज शाम साढ़े सात बजे मेहता निवास पर दिवाली भोज है।",
          "Hello, this is BakBak.ai's AI assistant. A reminder that the Mehtas' Diwali dinner is this evening at 7:30.",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. आठवण करून देतो, आज संध्याकाळी साडेसात वाजता मेहतांकडे दिवाळीचा कार्यक्रम आहे.",
        ],
        guest: ["जी, हम आ रहे हैं।", "Yes, we're coming.", "हो, आम्ही येत आहोत."],
        close: ["धन्यवाद, शुभ दीपावली!", "Thank you, happy Diwali!", "धन्यवाद, शुभ दीपावली!"],
        outcome: "Reminder delivered",
      },
    ],
  },
  {
    slug: "graduation",
    name: "Graduation Parties",
    blurb: "Celebrate the degree without chasing replies.",
    preview: "“The degree is done. Party Saturday.”",
    headline: ["Caps off.", "Calls made."],
    card: ["Riya", "Graduation party", "Sat, 7 PM", "Cafe Terrace"],
    intro:
      "BakBak.ai invites classmates, teachers and family, shares the plan and confirms who will cheer in person.",
    cta: "Hear a graduation invite",
    guest: "Arjun",
    voice: "aayan_hi_conversational",
    guestVoice: "rahul_hi_conversational",
    capabilities: [
      ["Celebration invitations", "Names the graduate and the achievement."],
      ["Guest confirmations", "A simple yes or no with headcount."],
      ["Event information", "Time and place, answered on the call."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्ते! मैं BakBak.ai का एआई सहायक हूँ। रिया की पढ़ाई पूरी होने की ख़ुशी में पार्टी है और आप आमंत्रित हैं। क्या आप आ पाएँगे?",
          "Hi! I'm BakBak.ai's AI assistant. Riya has graduated, and you're invited to the party. Can you come?",
          "नमस्कार! मी BakBak.ai चा एआय सहाय्यक आहे. रियाचं शिक्षण पूर्ण झाल्याच्या आनंदात पार्टी आहे आणि तुम्हाला आमंत्रण आहे. तुम्ही येऊ शकाल का?",
        ],
        question: ["बधाई! कब है?", "Congratulations to her! When is it?", "अभिनंदन! कधी आहे?"],
        answer: [
          "शनिवार शाम सात बजे, कैफ़े टेरेस, बेंगलुरु में। क्या आप आएँगे?",
          "Saturday at 7 in the evening, at Cafe Terrace, Bengaluru. Will you join?",
          "शनिवारी संध्याकाळी सात वाजता, कॅफे टेरेस, बेंगळुरू इथे. तुम्ही येणार ना?",
        ],
        confirm: ["शानदार! शनिवार को जश्न मनाएँगे।", "Excellent! See you Saturday to celebrate.", "झकास! शनिवारी जल्लोष करू."],
      },
    ],
    extras: [],
  },
  {
    slug: "corporate",
    name: "Corporate Parties",
    blurb: "Confirm attendance for the annual day without another email chain.",
    preview: "“Please confirm your attendance.”",
    headline: ["Attendance confirmed,", "not assumed."],
    card: ["Acme Technologies", "Annual day", "Fri, 5 PM", "Taj Convention Centre"],
    intro:
      "BakBak.ai calls employees and guests with a professional invitation, shares the agenda, answers questions and reports the numbers.",
    cta: "Hear a corporate invite",
    guest: "Mr. Nair",
    voice: "ritu_hi_customer",
    guestVoice: "kabir_hi_conversational",
    formal: true,
    capabilities: [
      ["Corporate invitations", "Formal wording on behalf of your company."],
      ["Attendance confirmations", "A clear list of who will attend."],
      ["Event schedules", "Shares the agenda you entered."],
      ["Guest enquiries", "Answers only from approved details."],
    ],
    invitations: [
      {
        id: "invite",
        label: "Invitation",
        open: [
          "नमस्कार। मैं BakBak.ai का एआई सहायक हूँ और एक्मे टेक्नोलॉजीज़ की ओर से फ़ोन कर रहा हूँ। आप हमारे वार्षिक समारोह में आमंत्रित हैं। क्या आप उपस्थित हो सकेंगे?",
          "Good afternoon. I'm BakBak.ai's AI assistant, calling on behalf of Acme Technologies. You are invited to our annual day. Will you be able to attend?",
          "नमस्कार. मी BakBak.ai चा एआय सहाय्यक आहे आणि ॲक्मे टेक्नॉलॉजीजच्या वतीने बोलत आहे. आमच्या वार्षिक समारंभाचं आपल्याला आमंत्रण आहे. आपण उपस्थित राहू शकाल का?",
        ],
        question: ["कार्यक्रम की रूपरेखा क्या है?", "What is the agenda?", "कार्यक्रमाची रूपरेषा काय आहे?"],
        answer: [
          "शुक्रवार शाम पाँच बजे पुरस्कार समारोह, फिर आठ बजे रात्रिभोज, ताज कन्वेंशन सेंटर में। क्या आप आएँगे?",
          "Awards at 5 on Friday evening, then dinner at 8, at the Taj Convention Centre. Will you attend?",
          "शुक्रवारी संध्याकाळी पाच वाजता पुरस्कार सोहळा, मग आठ वाजता स्नेहभोजन, ताज कन्व्हेन्शन सेंटरमध्ये. आपण येणार का?",
        ],
        confirm: ["धन्यवाद। आपकी उपस्थिति दर्ज कर ली गई है।", "Thank you. Your attendance is recorded.", "धन्यवाद. आपली उपस्थिती नोंदवली आहे."],
      },
    ],
    extras: [],
  },
];

export function findOccasion(slug: string): Occasion | undefined {
  return OCCASIONS.find((occasion) => occasion.slug === slug);
}
