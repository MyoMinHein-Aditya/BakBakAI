import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import { placeTestCall } from "@/modules/calls/test-call";

const testCallSchema = z.object({
  phone: z.string().trim().min(1),
  script: z.string().trim().min(1).max(4000),
  voiceProfileId: z.string().trim().min(1).nullable().optional(),
});

export const POST = withApiHandler<{ eventId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;
  const input = await parseJsonBody(request, testCallSchema);
  return ok(await placeTestCall(actor, eventId, input), 201);
});
