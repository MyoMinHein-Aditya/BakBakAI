import { ok, withApiHandler } from "@/lib/api-response";
import { ValidationError } from "@/lib/errors";
import { requireSuperAdmin } from "@/modules/wallet";
import { rejectPaymentRequest } from "@/modules/wallet/access";

export const POST = withApiHandler<{ requestId: string }>(async (request, context) => {
  const admin = await requireSuperAdmin(request);
  const requestId = (await context.params).requestId?.trim();
  if (!requestId) {
    throw new ValidationError("requestId route parameter is required");
  }
  const result = await rejectPaymentRequest({ requestId, adminId: admin.userId });
  return ok(result);
});
