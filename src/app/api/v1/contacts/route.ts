import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody, validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  createGuestSchema,
  createGuestService,
  listGuestsQuerySchema,
  prismaGuestRepository,
} from "@/modules/guests";

const guestService = createGuestService(prismaGuestRepository);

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
  const input = await parseJsonBody(request, createGuestSchema);
  const guest = await guestService.createGuest(actor, input);
  return ok(guest, 201);
});

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const filter = validateInput(listGuestsQuerySchema, extractQueryParams(request.url));
  const result = await guestService.listGuests(actor, filter);
  return ok(result.items, 200, { ...result.meta });
});
