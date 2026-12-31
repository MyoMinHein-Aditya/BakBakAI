import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import { listPaymentRequestsForUser, submitPaymentRequest } from "@/modules/wallet/access";

const submitSchema = z.object({
  guestCount: z.number().int().min(50).max(100_000),
  reference: z.string().trim().max(120).optional(),
});

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const requests = await listPaymentRequestsForUser(actor.userId);
  return ok(requests);
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, submitSchema);
  const created = await submitPaymentRequest({
    userId: actor.userId,
    guestCount: body.guestCount,
    reference: body.reference,
  });
  return ok(created, 201);
});
