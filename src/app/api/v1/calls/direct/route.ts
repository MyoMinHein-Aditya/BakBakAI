import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { ValidationError } from "@/shared/errors/errors";
import { enforceRateLimit } from "@/infrastructure/cache/rate-limit";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  initiateIndividualCall,
  listEventDirectResults,
} from "@/modules/calls/direct-call.service";

const initiateDirectCallSchema = z
  .object({
    eventId: z.string().trim().min(1, "eventId is required"),
    guestId: z.string().trim().min(1, "guestId is required"),
    forceRetry: z.boolean().optional(),
  })
  .strict();

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const eventId = request.nextUrl.searchParams.get("eventId")?.trim();
  if (!eventId) {
    throw new ValidationError("eventId query parameter is required");
  }
  const items = await listEventDirectResults(actor, eventId);
  return ok(items, 200);
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, initiateDirectCallSchema);

  await enforceRateLimit({
    bucket: "direct-call",
    identifier: `${actor.userId}:${input.guestId}`,
    limit: 6,
    windowSeconds: 60,
  });

  const result = await initiateIndividualCall(actor, input);
  return ok(result, result.duplicate ? 200 : 201);
});
