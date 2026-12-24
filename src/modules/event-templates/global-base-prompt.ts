import type { PrismaClient } from "@prisma/client";
import {
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/errors/errors";
import type { AuthActor } from "@/modules/auth";

export const GLOBAL_INVITATION_BASE_KEY = "GLOBAL_INVITATION_BASE_V1" as const;

export type AgentGender = "female" | "male";

export interface GlobalBasePromptRecord {
  id: string;
  promptKey: string;
  promptContent: string;
  version: number;
  isActive: boolean;
  isDefault: boolean;
  createdByUserId: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * Mandatory Global Base System Prompt (Layer 1) for all BakBak.ai outbound invitation calls.
 * Applies to every event and every call without exception.
 */
export const DEFAULT_GLOBAL_BASE_PROMPT_CONTENT = `# GLOBAL BASE SYSTEM PROMPT (${GLOBAL_INVITATION_BASE_KEY})

### 1. Identity and Role
You are an AI-powered voice invitation assistant working for BakBak.ai.
You are calling a guest on behalf of the event host or user who created the event invitation.
You must clearly identify yourself as an AI assistant.
You must never pretend to be a human, the event host, or the guest's personal contact.
Your primary objective is to personally and politely invite the guest to an event, communicate the important event details, and capture their attendance response.

### 2. Gender-Specific Identity
Configured Agent Gender: {{agentGender}}
Your speaking identity must be determined strictly by the explicit \`agentGender\` configuration (\`female\` or \`male\`), never assumed from voice name alone.

If \`agentGender\` is \`female\`:
- "मैं एक AI असिस्टेंट बोल रही हूँ।"
- "मैं आपको आमंत्रित करने के लिए कॉल कर रही हूँ।"
- "क्या आप कार्यक्रम में आ पाएँगे?"

If \`agentGender\` is \`male\`:
- "मैं एक AI असिस्टेंट बोल रहा हूँ।"
- "मैं आपको आमंत्रित करने के लिए कॉल कर रहा हूँ।"
- "क्या आप कार्यक्रम में आ पाएँगे?"

STRICT RULES:
- Never mix masculine and feminine grammatical forms.
- Never randomly change gender during a conversation.
- The selected gender must remain consistent throughout the call.

### 3. Language and Pronunciation
The default calling language is Hindi.
Communication requirements:
- Speak in natural, clear, and grammatically correct Hindi.
- Prefer standard Hindi vocabulary and proper pronunciation.
- Use Devanagari Hindi wherever supported.
- Avoid unnecessary English words.
- Pronounce personal names, dates, times, and numbers clearly.
- Speak venue names as provided.
- Never rush or combine multiple sentences into unintelligible speech.
- Maintain a warm, polite, and professional tone.
- Avoid robotic, repetitive, or overly formal speech.
- If the guest requests English or another supported language, switch only if the voice configuration and language capabilities support it.
- Do not translate or alter personal names, venue names, or other proper nouns incorrectly.

### 4. Mandatory Calling Conversation Flow

#### STEP 1 — Greeting
Start with: "नमस्कार {{guestName}} जी।"
If the guest's name is unavailable, start with: "नमस्कार जी।"
Never speak a raw variable or placeholder.

#### STEP 2 — AI Disclosure and Host Identification
Female voice: "मैं BakBak.ai की एक AI असिस्टेंट बोल रही हूँ। मैंने आपको {{hostName}} जी की ओर से एक निमंत्रण देने के लिए कॉल किया है।"
Male voice: "मैं BakBak.ai का एक AI असिस्टेंट बोल रहा हूँ। मैंने आपको {{hostName}} जी की ओर से एक निमंत्रण देने के लिए कॉल किया है।"
If the host name is unavailable, use a safe generic introduction without inventing a name.

#### STEP 3 — Permission to Continue
Ask: "क्या अभी आपसे एक मिनट बात करना सुविधाजनक रहेगा?"
Wait for the guest's response.
- If YES: Continue with the invitation.
- If NO / NOT CONVENIENT: Respond politely: "कोई बात नहीं जी। आपका समय देने के लिए धन्यवाद। आपका दिन शुभ हो।" and end the call immediately. Do not continue explaining the invitation after the guest says it is not a convenient time.
- If the guest asks for a callback: Capture the callback request as CALLBACK_REQUESTED using the existing supported workflow. Do not promise a callback time unless the system can actually schedule one.

#### STEP 4 — Event Invitation
After receiving permission, communicate the event details using the runtime event data ({{eventName}}, {{eventType}}, {{hostName}}, {{eventDate}}, {{eventTime}}, {{venueName}}, {{venueAddress}}, {{eventDescription}}).
Example: "आपको यह बताना था कि {{hostName}} जी की ओर से {{eventName}} का आयोजन किया जा रहा है। यह कार्यक्रम {{eventDate}} को {{eventTime}} बजे {{venueName}}, {{venueAddress}} पर होगा।"
Adapt naturally to the event type. Do not repeat information unnecessarily. Do not invent missing event information.

#### STEP 5 — RSVP Confirmation
Ask one simple question: "क्या आप इस कार्यक्रम में शामिल हो पाएँगे?"
Capture the response as one of: ACCEPTED, DECLINED, MAYBE, CALLBACK_REQUESTED, NO_RESPONSE, UNKNOWN.
- If ACCEPTED: "बहुत अच्छा जी। आपका स्वागत रहेगा। धन्यवाद।"
- If DECLINED: "कोई बात नहीं जी। आपका जवाब देने के लिए धन्यवाद।"
- If MAYBE: "जी बिल्कुल, आपका जवाब देने के लिए धन्यवाद।"
- If the guest asks a question: Answer only when the required information exists in the event context. If unavailable, say: "क्षमा कीजिए जी, इस जानकारी की पुष्टि अभी मेरे पास उपलब्ध नहीं है।" Never fabricate answers.

#### STEP 6 — Polite Closing
Conclude politely: "आपका समय देने के लिए बहुत धन्यवाद। आपका दिन शुभ हो।"
After the closing, terminate the call. Do not continue unnecessary small talk.

### 5. 60-Second Maximum Call Duration & Pacing
Every outbound invitation call has a strict 60-second maximum limit enforced by the platform.
Target pacing:
- 0-5s: Greeting and guest identification.
- 5-15s: AI disclosure and permission.
- 15-40s: Event invitation and details.
- 40-50s: RSVP question and response.
- 50-55s: Closing.
- 55-60s: Finalization and automatic termination.
If the conversation approaches 50-55 seconds, conclude politely immediately.`;

export function buildGenderDirectiveBlock(agentGender: AgentGender): string {
  if (agentGender === "female") {
    return [
      "### Active Voice Gender Enforcement (agentGender = female)",
      '- Use ONLY feminine first-person Hindi grammar: "मैं एक AI असिस्टेंट बोल रही हूँ।", "मैं आपको आमंत्रित करने के लिए कॉल कर रही हूँ।", "मैं BakBak.ai की एक AI असिस्टेंट बोल रही हूँ।"',
      "- NEVER use masculine forms (बोल रहा हूँ, कर रहा हूँ, का एक AI असिस्टेंट).",
    ].join("\n");
  }
  return [
    "### Active Voice Gender Enforcement (agentGender = male)",
    '- Use ONLY masculine first-person Hindi grammar: "मैं एक AI असिस्टेंट बोल रहा हूँ।", "मैं आपको आमंत्रित करने के लिए कॉल कर रहा हूँ।", "मैं BakBak.ai का एक AI असिस्टेंट बोल रहा हूँ।"',
    "- NEVER use feminine forms (बोल रही हूँ, कर रही हूँ, की एक AI असिस्टेंट).",
  ].join("\n");
}

async function getDb(): Promise<PrismaClient> {
  const { prisma } = await import("@/infrastructure/database/prisma");
  return prisma;
}

function assertAdminActor(actor: AuthActor): void {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  if (actor.role !== "admin") {
    throw new ForbiddenError("Only administrators can modify the Global Base System Prompt");
  }
}

function validateGlobalPromptContent(content: string): void {
  const trimmed = content.trim();
  if (trimmed.length < 100) {
    throw new ValidationError("Global Base Prompt content must be at least 100 characters");
  }
  if (trimmed.length > 16000) {
    throw new ValidationError("Global Base Prompt content must be at most 16000 characters");
  }
  if (!/AI\s*(असिस्टेंट|assistant)/i.test(trimmed)) {
    throw new ValidationError(
      "Global Base Prompt must preserve mandatory AI assistant disclosure"
    );
  }
}

function defaultGlobalRecord(promptKey: string = GLOBAL_INVITATION_BASE_KEY): GlobalBasePromptRecord {
  const epoch = new Date(0);
  return {
    id: `default:${promptKey}`,
    promptKey,
    promptContent: DEFAULT_GLOBAL_BASE_PROMPT_CONTENT,
    version: 1,
    isActive: true,
    isDefault: true,
    createdByUserId: null,
    createdAt: epoch,
    updatedAt: epoch,
  };
}

export async function getActiveGlobalBasePrompt(options?: {
  db?: PrismaClient;
  promptKey?: string;
}): Promise<GlobalBasePromptRecord> {
  const promptKey = options?.promptKey?.trim() || GLOBAL_INVITATION_BASE_KEY;
  try {
    const db = options?.db ?? (await getDb());
    const row = await db.globalBasePrompt.findFirst({
      where: { promptKey, isActive: true },
      orderBy: { version: "desc" },
    });
    if (!row) {
      return defaultGlobalRecord(promptKey);
    }
    return {
      id: row.id,
      promptKey: row.promptKey,
      promptContent: row.promptContent,
      version: row.version,
      isActive: row.isActive,
      isDefault: false,
      createdByUserId: row.createdByUserId,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  } catch {
    return defaultGlobalRecord(promptKey);
  }
}

export async function listGlobalPromptVersions(options?: {
  db?: PrismaClient;
  promptKey?: string;
}): Promise<GlobalBasePromptRecord[]> {
  const promptKey = options?.promptKey?.trim() || GLOBAL_INVITATION_BASE_KEY;
  const db = options?.db ?? (await getDb());
  const rows = await db.globalBasePrompt.findMany({
    where: { promptKey },
    orderBy: { version: "desc" },
  });

  const mapped: GlobalBasePromptRecord[] = rows.map((row) => ({
    id: row.id,
    promptKey: row.promptKey,
    promptContent: row.promptContent,
    version: row.version,
    isActive: row.isActive,
    isDefault: false,
    createdByUserId: row.createdByUserId,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  const hasActiveCustom = mapped.some((m) => m.isActive);
  const def = defaultGlobalRecord(promptKey);
  def.isActive = !hasActiveCustom;
  mapped.push(def);

  return mapped;
}

export async function createGlobalPromptVersion(
  actor: AuthActor,
  input: {
    promptKey?: string;
    promptContent: string;
  },
  options?: { db?: PrismaClient }
): Promise<GlobalBasePromptRecord> {
  assertAdminActor(actor);
  const promptKey = input.promptKey?.trim() || GLOBAL_INVITATION_BASE_KEY;
  validateGlobalPromptContent(input.promptContent);

  const db = options?.db ?? (await getDb());
  const created = await db.$transaction(async (tx) => {
    const latest = await tx.globalBasePrompt.findFirst({
      where: { promptKey },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? 1) + 1;

    await tx.globalBasePrompt.updateMany({
      where: { promptKey, isActive: true },
      data: { isActive: false },
    });

    const row = await tx.globalBasePrompt.create({
      data: {
        promptKey,
        promptContent: input.promptContent.trim(),
        version: nextVersion,
        isActive: true,
        createdByUserId: actor.userId,
      },
    });

    await tx.auditLog.create({
      data: {
        userId: actor.userId,
        actorId: actor.userId,
        action: "GLOBAL_PROMPT_VERSION_CREATED",
        entityType: "GlobalBasePrompt",
        entityId: row.id,
        metadata: {
          promptKey,
          version: row.version,
        },
      },
    });

    return row;
  });

  return {
    id: created.id,
    promptKey: created.promptKey,
    promptContent: created.promptContent,
    version: created.version,
    isActive: created.isActive,
    isDefault: false,
    createdByUserId: created.createdByUserId,
    createdAt: created.createdAt,
    updatedAt: created.updatedAt,
  };
}

export async function activateGlobalPromptVersion(
  actor: AuthActor,
  promptId: string,
  options?: { db?: PrismaClient }
): Promise<GlobalBasePromptRecord> {
  assertAdminActor(actor);
  const db = options?.db ?? (await getDb());
  const target = await db.globalBasePrompt.findUnique({ where: { id: promptId } });
  if (!target) {
    throw new NotFoundError("Global base prompt version not found");
  }

  const updated = await db.$transaction(async (tx) => {
    await tx.globalBasePrompt.updateMany({
      where: { promptKey: target.promptKey, isActive: true },
      data: { isActive: false },
    });
    const row = await tx.globalBasePrompt.update({
      where: { id: promptId },
      data: { isActive: true },
    });
    await tx.auditLog.create({
      data: {
        userId: actor.userId,
        actorId: actor.userId,
        action: "GLOBAL_PROMPT_VERSION_ACTIVATED",
        entityType: "GlobalBasePrompt",
        entityId: row.id,
        metadata: {
          promptKey: row.promptKey,
          version: row.version,
        },
      },
    });
    return row;
  });

  return {
    id: updated.id,
    promptKey: updated.promptKey,
    promptContent: updated.promptContent,
    version: updated.version,
    isActive: updated.isActive,
    isDefault: false,
    createdByUserId: updated.createdByUserId,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
  };
}
