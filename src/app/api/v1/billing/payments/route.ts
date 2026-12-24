import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { recordManualPayment } from "@/modules/billing/billing.service";

const schema = z
  .object({
    invoiceId: z.string().trim().min(1),
    amountPaise: z.number().int().positive(),
    method: z.string().trim().min(1).max(60),
    referenceNo: z.string().trim().min(1).max(120),
    notes: z.string().trim().max(500).optional(),
  })
  .strict();

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, schema);
  const result = await recordManualPayment(actor, input);
  return ok(result, 201);
});
