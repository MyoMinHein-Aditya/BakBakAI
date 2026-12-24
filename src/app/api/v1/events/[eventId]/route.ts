import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  getPublicEventAgentStatus,
  provisionOrSyncEventAgent,
} from "@/modules/event-agents";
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
  const agent = await getPublicEventAgentStatus(event.id);
  return ok({ ...event, agent });
});

export const PATCH = withApiHandler<EventRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;
  const input = await parseJsonBody(request, updateEventSchema);
  const event = await eventService.updateEvent(actor, eventId, input);
  const shouldSyncAgent =
    input.title !== undefined ||
    input.scriptTemplate !== undefined ||
    input.languageCode !== undefined;

  const agent = shouldSyncAgent
    ? await provisionOrSyncEventAgent({
        userId: event.userId,
        eventId: event.id,
        title: event.title,
        scriptTemplate: event.scriptTemplate,
        languageCode: event.languageCode,
      })
    : await getPublicEventAgentStatus(event.id);

  return ok({ ...event, agent });
});

export const DELETE = withApiHandler<EventRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;
  const event = await eventService.deleteEvent(actor, eventId);
  return ok(event);
});
