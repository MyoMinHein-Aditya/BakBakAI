import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { generateMonthlyInvoice } from "@/modules/billing/billing.service";

const schema = z
  .object({
    periodStart: z.coerce.date(),
    periodEnd: z.coerce.date(),
  })
  .strict();

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, schema);
  const result = await generateMonthlyInvoice(actor, input);
  return ok(result, result.created ? 201 : 200);
});
