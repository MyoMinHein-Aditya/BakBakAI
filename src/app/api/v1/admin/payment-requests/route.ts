import { ok, withApiHandler } from "@/lib/api-response";
import { requireSuperAdmin } from "@/modules/wallet";
import { listAllPaymentRequests } from "@/modules/wallet/access";

export const GET = withApiHandler(async (request) => {
  await requireSuperAdmin(request);
  const requests = await listAllPaymentRequests();
  return ok(requests);
});
