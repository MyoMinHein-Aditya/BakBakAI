import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import {
  createEventService,
  prismaEventRepository,
  updateEventSchema,
} from "@/modules/events";

const eventService = createEventService(prismaEventRepository);

type EventRouteParams = { eventId: string };

export const GET = withApiHandler<EventRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;
  const event = await eventService.getEventById(actor, eventId);
  return ok(event);
});

export const PATCH = withApiHandler<EventRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;
  const input = await parseJsonBody(request, updateEventSchema);
  const event = await eventService.updateEvent(actor, eventId, input);
  return ok(event);
});

export const DELETE = withApiHandler<EventRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;
  const event = await eventService.deleteEvent(actor, eventId);
  return ok(event);
});
