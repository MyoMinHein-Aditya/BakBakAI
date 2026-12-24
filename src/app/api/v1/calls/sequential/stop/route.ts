import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { stopSequentialBatch } from "@/modules/calls/sequential-call.service";

const stopSchema = z
  .object({
    eventId: z.string().trim().min(1, "eventId is required"),
  })
  .strict();

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, stopSchema);
  const batch = await stopSequentialBatch(actor, input.eventId);
  return ok(batch, 200);
});
