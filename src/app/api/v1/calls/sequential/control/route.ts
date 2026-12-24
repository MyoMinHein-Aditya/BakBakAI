import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  pauseSequentialBatch,
  resumeSequentialBatch,
  stopSequentialBatch,
} from "@/modules/calls/sequential-call.service";

const controlSchema = z
  .object({
    eventId: z.string().trim().min(1, "eventId is required"),
    action: z.enum(["pause", "resume", "cancel"]),
  })
  .strict();

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, controlSchema);

  if (input.action === "pause") {
    return ok(await pauseSequentialBatch(actor, input.eventId), 200);
  }
  if (input.action === "resume") {
    return ok(await resumeSequentialBatch(actor, input.eventId), 200);
  }
  return ok(await stopSequentialBatch(actor, input.eventId), 200);
});
