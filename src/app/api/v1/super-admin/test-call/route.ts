import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requirePlatformSuperAdmin } from "@/modules/organizations";
import {
  dispatchSuperAdminTestCall,
  getSuperAdminTestPreflight,
  getSuperAdminTestRunResult,
} from "@/modules/super-admin-test/test-portal.service";

const dispatchSchema = z.object({
  phone: z.string().trim().min(10).max(20),
  clientRequestId: z.string().trim().min(1).max(64).optional(),
  eventId: z.string().trim().min(1).optional(),
  guestName: z.string().trim().min(1).max(100).optional(),
});

export const POST = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, dispatchSchema);
  return ok(await dispatchSuperAdminTestCall(admin, body), 201);
});

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const params = new URL(request.url).searchParams;
  const testRunId = params.get("testRunId")?.trim();
  if (!testRunId || params.get("preflight") === "1") {
    return ok(getSuperAdminTestPreflight());
  }
  return ok(await getSuperAdminTestRunResult(testRunId));
});
