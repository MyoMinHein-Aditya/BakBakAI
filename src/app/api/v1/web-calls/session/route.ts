import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import { createBrowserWebCallSession } from "@/modules/voice/web-call-session";

const createWebCallSessionSchema = z.object({
  eventId: z.string().trim().min(1),
  guestId: z.string().trim().min(1).nullable().optional(),
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, createWebCallSessionSchema);
  const session = await createBrowserWebCallSession(actor, {
    eventId: body.eventId,
    guestId: body.guestId ?? null,
    requestOrigin: request.headers.get("origin"),
  });
  return ok(session, 201);
});
