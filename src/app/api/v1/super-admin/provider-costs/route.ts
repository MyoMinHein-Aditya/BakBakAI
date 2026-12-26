import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requirePlatformSuperAdmin } from "@/modules/organizations";
import {
  getProviderCostDashboard,
  reconcileCallCost,
  upsertRateCard,
} from "@/modules/organizations/cost-accounting.service";

const rateCardSchema = z.object({
  provider: z.string().trim().min(1).max(40),
  service: z.string().trim().min(1).max(40),
  unit: z.enum(["PER_MINUTE", "PER_SECOND", "PER_1K_TOKENS", "PER_1K_CHARS", "PER_REQUEST"]),
  ratePaise: z.number().min(0),
  gstPercent: z.number().min(0).max(50).optional(),
  source: z.string().trim().min(2).max(200),
  effectiveFrom: z.string().trim().min(4),
  isVerified: z.boolean().optional(),
});

const reconcileSchema = z.object({
  callAttemptId: z.string().trim().min(1),
  reconciledProviderCostPaise: z.number().int().min(0),
  rateNote: z.string().trim().max(300).optional(),
});

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  const includeDemo = url.searchParams.get("includeDemo") !== "false";
  return ok(await getProviderCostDashboard({ includeDemo }));
});

export const POST = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, rateCardSchema);
  return ok(await upsertRateCard(body, admin), 201);
});

export const PATCH = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, reconcileSchema);
  return ok(await reconcileCallCost(body, admin));
});
