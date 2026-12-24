import { ok, withApiHandler } from "@/lib/api-response";
import { requireAuth } from "@/modules/auth";
import { listBolnaExtractions, refreshBolnaCalls } from "@/modules/extractions";

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const eventId = request.nextUrl.searchParams.get("eventId") ?? undefined;
  await refreshBolnaCalls(actor.userId);
  return ok(await listBolnaExtractions(actor.userId, eventId), 200);
});
