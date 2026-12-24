import type { PrismaClient } from "@prisma/client";
import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "@/shared/errors/errors";
import type { AuthActor } from "@/modules/auth";
import { DEFAULT_EVENT_BASE_PROMPTS, getDefaultBasePrompt } from "@/modules/event-templates/base-prompts";
import { assignedEventTypeSchema } from "@/modules/event-templates/event-templates.schemas";
import {
  ASSIGNED_EVENT_TYPES,
  type AssignedEventType,
  type EventPromptRecord,
} from "@/modules/event-templates/event-templates.types";

async function getDb(): Promise<PrismaClient> {
  const { prisma } = await import("@/infrastructure/database/prisma");
  return prisma;
}

function assertAdminActor(actor: AuthActor): void {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  if (actor.role !== "admin") {
    throw new ForbiddenError("Only administrators can modify event base prompts");
  }
}

const FORBIDDEN_OVERRIDE_PATTERNS = [
  /ignore\s+(all\s+)?(previous|global|system)\s+rules/i,
  /override\s+(global|system|safety)\s+prompt/i,
  /UNIVERSAL EVENT INVITATION\s*—\s*MASTER SYSTEM PROMPT/i,
];

function validatePromptContentSafety(content: string): void {
  const trimmed = content.trim();
  if (trimmed.length < 20) {
    throw new ValidationError("Prompt content must be at least 20 characters");
  }
  if (trimmed.length > 8000) {
    throw new ValidationError("Prompt content must be at most 8000 characters");
  }
  for (const pattern of FORBIDDEN_OVERRIDE_PATTERNS) {
    if (pattern.test(trimmed)) {
      throw new ValidationError(
        "Event-specific prompts cannot override Layer 1 global system or safety rules"
      );
    }
  }
}

function defaultToRecord(eventType: AssignedEventType): EventPromptRecord {
  const def = getDefaultBasePrompt(eventType);
  const epoch = new Date(0);
  return {
    promptId: `default:${eventType}`,
    eventType,
    promptName: def.promptName,
    promptContent: def.promptContent,
    version: 0,
    isActive: true,
    isDefault: true,
    createdAt: epoch,
    updatedAt: epoch,
  };
}

export async function getActiveBasePrompt(
  eventType: AssignedEventType,
  options?: { db?: PrismaClient }
): Promise<EventPromptRecord> {
  try {
    const db = options?.db ?? (await getDb());
    const row = await db.eventBasePrompt.findFirst({
      where: { eventType, isActive: true },
      orderBy: { version: "desc" },
    });
    if (!row) {
      return defaultToRecord(eventType);
    }
    return {
      promptId: row.id,
      eventType: row.eventType as AssignedEventType,
      promptName: row.promptName,
      promptContent: row.promptContent,
      version: row.version,
      isActive: row.isActive,
      isDefault: false,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
    };
  } catch {
    // Safe fallback if DB is not initialized in unit test or offline contexts
    return defaultToRecord(eventType);
  }
}

export async function listActiveBasePrompts(
  options?: { db?: PrismaClient }
): Promise<EventPromptRecord[]> {
  return Promise.all(
    ASSIGNED_EVENT_TYPES.map((eventType) => getActiveBasePrompt(eventType, options))
  );
}

export async function listPromptVersions(
  rawEventType: string,
  options?: { db?: PrismaClient }
): Promise<EventPromptRecord[]> {
  const parsed = assignedEventTypeSchema.safeParse(rawEventType);
  if (!parsed.success) {
    throw new ValidationError(`Unsupported eventType '${rawEventType}'`);
  }
  const eventType = parsed.data;
  const db = options?.db ?? (await getDb());
  const rows = await db.eventBasePrompt.findMany({
    where: { eventType },
    orderBy: { version: "desc" },
  });

  const mapped: EventPromptRecord[] = rows.map((row) => ({
    promptId: row.id,
    eventType: row.eventType as AssignedEventType,
    promptName: row.promptName,
    promptContent: row.promptContent,
    version: row.version,
    isActive: row.isActive,
    isDefault: false,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  }));

  const hasActiveCustom = mapped.some((m) => m.isActive);
  const defaultRecord = defaultToRecord(eventType);
  defaultRecord.isActive = !hasActiveCustom;
  mapped.push(defaultRecord);

  return mapped;
}

export async function createPromptVersion(
  actor: AuthActor,
  input: {
    eventType: string;
    promptName?: string;
    promptContent: string;
  },
  options?: { db?: PrismaClient }
): Promise<EventPromptRecord> {
  assertAdminActor(actor);

  const parsed = assignedEventTypeSchema.safeParse(input.eventType);
  if (!parsed.success) {
    throw new ValidationError(`Unsupported eventType '${input.eventType}'`);
  }
  const eventType = parsed.data;
  validatePromptContentSafety(input.promptContent);

  const promptName =
    input.promptName?.trim() || DEFAULT_EVENT_BASE_PROMPTS[eventType].promptName;
  const db = options?.db ?? (await getDb());

  const created = await db.$transaction(async (tx) => {
    const latest = await tx.eventBasePrompt.findFirst({
      where: { eventType },
      orderBy: { version: "desc" },
      select: { version: true },
    });
    const nextVersion = (latest?.version ?? 0) + 1;

    await tx.eventBasePrompt.updateMany({
      where: { eventType, isActive: true },
      data: { isActive: false },
    });

    return tx.eventBasePrompt.create({
      data: {
        eventType,
        promptName,
        promptContent: input.promptContent.trim(),
        version: nextVersion,
        isActive: true,
      },
    });
  });

  return {
    promptId: created.id,
    eventType: created.eventType as AssignedEventType,
    promptName: created.promptName,
    promptContent: created.promptContent,
    version: created.version,
    isActive: created.isActive,
    isDefault: false,
    createdAt: created.createdAt,
    updatedAt: created.updatedAt,
  };
}

export async function activatePromptVersion(
  actor: AuthActor,
  promptId: string,
  options?: { db?: PrismaClient }
): Promise<EventPromptRecord> {
  assertAdminActor(actor);
  const db = options?.db ?? (await getDb());

  const target = await db.eventBasePrompt.findUnique({ where: { id: promptId } });
  if (!target) {
    throw new NotFoundError("Event base prompt version not found");
  }

  const updated = await db.$transaction(async (tx) => {
    await tx.eventBasePrompt.updateMany({
      where: { eventType: target.eventType, isActive: true },
      data: { isActive: false },
    });
    return tx.eventBasePrompt.update({
      where: { id: promptId },
      data: { isActive: true },
    });
  });

  return {
    promptId: updated.id,
    eventType: updated.eventType as AssignedEventType,
    promptName: updated.promptName,
    promptContent: updated.promptContent,
    version: updated.version,
    isActive: updated.isActive,
    isDefault: false,
    createdAt: updated.createdAt,
    updatedAt: updated.updatedAt,
  };
}

export async function resetToDefaultPrompt(
  actor: AuthActor,
  rawEventType: string,
  options?: { db?: PrismaClient }
): Promise<EventPromptRecord> {
  assertAdminActor(actor);
  const parsed = assignedEventTypeSchema.safeParse(rawEventType);
  if (!parsed.success) {
    throw new ValidationError(`Unsupported eventType '${rawEventType}'`);
  }
  const eventType = parsed.data;
  const db = options?.db ?? (await getDb());

  await db.eventBasePrompt.updateMany({
    where: { eventType, isActive: true },
    data: { isActive: false },
  });

  return defaultToRecord(eventType);
}
