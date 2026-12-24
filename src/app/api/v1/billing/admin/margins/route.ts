import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { getAdminMarginReport } from "@/modules/billing/billing.service";

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const report = await getAdminMarginReport(actor);
  return ok(report, 200);
});
