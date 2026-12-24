import { ok, withApiHandler } from "@/lib/api-response";
import { getAdminOverview, requireSuperAdmin } from "@/modules/wallet";

export const GET = withApiHandler(async (request) => {
  await requireSuperAdmin(request);
  return ok(await getAdminOverview());
});
