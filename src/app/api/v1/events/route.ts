import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody, validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import { provisionOrSyncEventAgent } from "@/modules/event-agents";
import {
  createEventSchema,
  createEventService,
  listEventsQuerySchema,
  prismaEventRepository,
} from "@/modules/events";

const eventService = createEventService(prismaEventRepository);

function extractQueryParams(url: string): Record<string, string> {
  const { searchParams } = new URL(url);
  const result: Record<string, string> = {};
  for (const [key, value] of searchParams.entries()) {
    if (value.trim().length > 0) {
      result[key] = value;
    }
  }
  return result;
}

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, createEventSchema);
  const event = await eventService.createEvent(actor, input);
  const agent = await provisionOrSyncEventAgent({
    userId: event.userId,
    eventId: event.id,
    title: event.title,
    scriptTemplate: event.scriptTemplate,
    languageCode: event.languageCode,
  });
  return ok({ ...event, agent }, 201);
});

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const filter = validateInput(listEventsQuerySchema, extractQueryParams(request.url));
  const result = await eventService.listEvents(actor, filter);
  return ok(result.items, 200, { ...result.meta });
});
