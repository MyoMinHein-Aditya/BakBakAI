export const ASSIGNED_EVENT_TYPES = [
  "birthday_party",
  "wedding_ceremony",
  "engagement_ceremony",
  "wedding_anniversary",
  "baby_shower",
] as const;

export type AssignedEventType = (typeof ASSIGNED_EVENT_TYPES)[number];

export interface BirthdayPartyData {
  birthdayPersonName: string;
  ageTurning: number;
  birthdayDate: string;
  theme?: string | null;
  dressCode?: string | null;
  specialInstructions?: string | null;
}

export interface WeddingCeremonyData {
  brideName: string;
  groomName: string;
  familyHostNames: string;
  weddingDate: string;
  ceremonyTime: string;
  receptionDate?: string | null;
  receptionVenue?: string | null;
  dressCode?: string | null;
  additionalFunctions?: string | null;
}

export interface EngagementCeremonyData {
  brideToBeName: string;
  groomToBeName: string;
  familyHostNames: string;
  engagementDate: string;
  ceremonyTime: string;
  dressCode?: string | null;
  additionalInstructions?: string | null;
}

export interface WeddingAnniversaryData {
  coupleNames: string;
  anniversaryNumber: number;
  anniversaryDate: string;
  celebrationType?: string | null;
  dressCode?: string | null;
  specialMessage?: string | null;
}

export interface BabyShowerData {
  parentsToBeNames: string;
  babyShowerDate: string;
  ceremonyTime: string;
  theme?: string | null;
  dressCode?: string | null;
  giftPreferences?: string | null;
  specialInstructions?: string | null;
}

export type EventSpecificData =
  | BirthdayPartyData
  | WeddingCeremonyData
  | EngagementCeremonyData
  | WeddingAnniversaryData
  | BabyShowerData;

export interface EventFieldDefinition {
  key: string;
  label: string;
  type: "text" | "number" | "date" | "time" | "textarea";
  required: boolean;
  placeholder: string;
  maxLength?: number;
  min?: number;
  max?: number;
  helperText?: string;
}

export interface EventTemplateDefinition {
  id: AssignedEventType;
  name: string;
  displayName: string;
  description: string;
  icon: string;
  specificFields: EventFieldDefinition[];
}

export interface EventPromptRecord {
  promptId: string;
  eventType: AssignedEventType;
  promptName: string;
  promptContent: string;
  version: number;
  isActive: boolean;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface RenderedInvitationContent {
  eventType: AssignedEventType;
  voiceInvitation: string;
  whatsappInvitation: string;
  editableVoiceScript: string;
}
