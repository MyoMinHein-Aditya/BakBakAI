import { ok, withApiHandler } from "@/lib/api-response";
import { requireAuth } from "@/modules/auth";
import { syncCallExecution } from "@/modules/calls/direct-call.service";

export const POST = withApiHandler<{ callId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { callId } = await context.params;
  const result = await syncCallExecution(actor, callId);
  return ok(result, 200);
});
