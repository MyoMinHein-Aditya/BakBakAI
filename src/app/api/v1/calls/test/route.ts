import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { ValidationError } from "@/lib/errors";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import { createCallsService } from "@/modules/calls/calls.service";

const singleTestCallSchema = z
  .object({
    eventId: z.string().trim().min(1),
    guestId: z.string().trim().min(1).optional(),
    /** A number the host typed, instead of picking a guest. */
    phone: z.string().trim().min(1).max(32).optional(),
    confirmPaidCall: z.literal(true),
  })
  .refine((body) => Boolean(body.guestId) !== Boolean(body.phone), {
    message: "Choose a guest or type a phone number",
  });

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, singleTestCallSchema);
  const service = createCallsService();
  if (!service.startSingleTestCall) {
    throw new ValidationError("Single Test Call is not enabled");
  }
  const result = await service.startSingleTestCall(actor, body);
  return ok(result);
});
