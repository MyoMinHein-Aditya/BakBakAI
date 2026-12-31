import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { ValidationError } from "@/lib/errors";
import { parseJsonBody } from "@/lib/validation";
import { adjustWallet, requireSuperAdmin } from "@/modules/wallet";

const adjustSchema = z.object({
  /** Rupees, positive to add credit and negative to remove it. Up to two decimals. */
  amountRupees: z.number().finite(),
  note: z.string().trim().max(200).optional(),
  idempotencyKey: z.string().trim().min(1).max(100).optional(),
});

export const POST = withApiHandler<{ userId: string }>(async (request, context) => {
  const admin = await requireSuperAdmin(request);
  const userId = (await context.params).userId?.trim();
  if (!userId) {
    throw new ValidationError("userId route parameter is required");
  }
  const body = await parseJsonBody(request, adjustSchema);
  const result = await adjustWallet({
    adminId: admin.userId,
    userId,
    amountPaise: Math.round(body.amountRupees * 100),
    note: body.note,
    idempotencyKey: body.idempotencyKey,
  });
  return ok(result);
});
