import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import { parseJsonBody } from "@/lib/validation";
import { getSuperAdminServiceControl, requirePlatformSuperAdmin } from "@/modules/organizations";
import { getVoiceRegistry } from "@/modules/voice/tts-compatibility";

const SETTINGS_KEY = "super_admin_config";

export interface PlatformConfigValue {
  defaultTestRecipientLimit: number;
  allowTestCalls: boolean;
  maintenanceNotice: string;
}

const DEFAULT_CONFIG: PlatformConfigValue = {
  defaultTestRecipientLimit: 2,
  allowTestCalls: true,
  maintenanceNotice: "",
};

const updateSettingsSchema = z.object({
  defaultTestRecipientLimit: z.number().int().min(1).max(5).optional(),
  allowTestCalls: z.boolean().optional(),
  maintenanceNotice: z.string().trim().max(300).optional(),
});

async function readSavedConfig(): Promise<PlatformConfigValue> {
  const row = await prisma.platformSetting
    .findUnique({
      where: { key: SETTINGS_KEY },
      select: { value: true },
    })
    .catch(() => null);
  if (!row || typeof row.value !== "object" || row.value === null) {
    return { ...DEFAULT_CONFIG };
  }
  const v = row.value as Partial<PlatformConfigValue>;
  return {
    defaultTestRecipientLimit:
      typeof v.defaultTestRecipientLimit === "number"
        ? Math.min(5, Math.max(1, v.defaultTestRecipientLimit))
        : DEFAULT_CONFIG.defaultTestRecipientLimit,
    allowTestCalls:
      typeof v.allowTestCalls === "boolean" ? v.allowTestCalls : DEFAULT_CONFIG.allowTestCalls,
    maintenanceNotice:
      typeof v.maintenanceNotice === "string"
        ? v.maintenanceNotice
        : DEFAULT_CONFIG.maintenanceNotice,
  };
}

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const [serviceControl, savedConfig] = await Promise.all([
    getSuperAdminServiceControl(),
    readSavedConfig(),
  ]);
  const voices = getVoiceRegistry({ activeOnly: true });
  return ok({
    frozenVoiceEngine: serviceControl.providers,
    limits: serviceControl.limits,
    voiceRegistry: voices,
    savedConfig,
    testLimits: {
      defaultRecipients: savedConfig.defaultTestRecipientLimit,
      maxRecipients: 5,
      maxConcurrency: 1,
      autoRetry: false,
    },
  });
});

export const PATCH = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, updateSettingsSchema);
  const previous = await readSavedConfig();
  const next: PlatformConfigValue = {
    defaultTestRecipientLimit:
      body.defaultTestRecipientLimit ?? previous.defaultTestRecipientLimit,
    allowTestCalls: body.allowTestCalls ?? previous.allowTestCalls,
    maintenanceNotice: body.maintenanceNotice ?? previous.maintenanceNotice,
  };

  await prisma.platformSetting.upsert({
    where: { key: SETTINGS_KEY },
    create: {
      key: SETTINGS_KEY,
      value: next as unknown as object,
      updatedBy: admin.userId,
    },
    update: {
      value: next as unknown as object,
      updatedBy: admin.userId,
    },
  });

  await prisma.auditLog
    .create({
      data: {
        userId: admin.userId,
        actorId: admin.userId,
        action: "SUPER_ADMIN_UPDATE_SETTINGS",
        entityType: "PlatformSettings",
        entityId: SETTINGS_KEY,
        metadata: { previousState: { ...previous }, newState: { ...next } } as unknown as object,
      },
    })
    .catch(() => undefined);

  return ok({ updated: true, savedConfig: next });
});
