import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { ValidationError } from "@/shared/errors/errors";
import { enforceRateLimit } from "@/infrastructure/cache/rate-limit";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  getSequentialBatchStatus,
  startSequentialBatch,
} from "@/modules/calls/sequential-call.service";

const startSchema = z
  .object({
    eventId: z.string().trim().min(1, "eventId is required"),
  })
  .strict();

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const eventId = request.nextUrl.searchParams.get("eventId")?.trim();
  if (!eventId) {
    throw new ValidationError("eventId query parameter is required");
  }
  const batch = await getSequentialBatchStatus(actor, eventId);
  return ok(batch, 200);
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, startSchema);

  await enforceRateLimit({
    bucket: "sequential-start",
    identifier: `${actor.userId}:${input.eventId}`,
    limit: 5,
    windowSeconds: 60,
  });

  const result = await startSequentialBatch(actor, input.eventId);
  return ok(result, result.alreadyRunning ? 200 : 202);
});
