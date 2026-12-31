import { ok, withApiHandler } from "@/lib/api-response";
import { requireAuth } from "@/modules/auth";
import { getMyWallet } from "@/modules/wallet";

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  return ok(await getMyWallet(actor.userId));
});
