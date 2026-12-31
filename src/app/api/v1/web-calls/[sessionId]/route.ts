import { ok, withApiHandler } from "@/lib/api-response";
import { ForbiddenError, NotFoundError } from "@/lib/errors";
import { requireAuth } from "@/modules/auth";
import { getBrowserWebCallSession } from "@/modules/voice/web-call-session";

export const GET = withApiHandler(async (request, context) => {
  const actor = await requireAuth(request);
  const params = await context.params;
  const rawId = params?.sessionId;
  const sessionId = Array.isArray(rawId) ? rawId[0] : rawId;
  if (!sessionId) {
    throw new NotFoundError("Web call session not found");
  }
  const session = await getBrowserWebCallSession(sessionId);
  if (!session) {
    throw new NotFoundError("Web call session not found");
  }
  if (session.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have access to this web call session");
  }
  return ok({
    sessionId: session.sessionId,
    eventId: session.eventId,
    guestId: session.guestId,
    transportType: session.transportType,
    executionMode: session.executionMode,
    billingCoverage: session.billingCoverage,
    status: session.status,
    promptId: session.promptId,
    promptVersion: session.promptVersion,
    sharedContractVersion: session.sharedContractVersion,
    agentGender: session.agentGender,
    ttsSpeaker: session.ttsSpeaker,
    eventType: session.eventType,
    createdAt: session.createdAt,
    startedAt: session.startedAt,
    endedAt: session.endedAt,
    durationSeconds: session.durationSeconds,
    endReason: session.endReason,
    errorCode: session.errorCode,
    errorMessage: session.errorMessage,
    transcript: session.transcript,
  });
});
