import { ok, withApiHandler } from "@/shared/api/api-response";
import { requireAuth } from "@/modules/auth";
import { createCallsService } from "@/modules/calls";

const callsService = createCallsService();

export const GET = withApiHandler<{ callId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { callId } = await context.params;
  const callJob = await callsService.getCallById(actor, callId);
  return ok(callJob, 200);
});
