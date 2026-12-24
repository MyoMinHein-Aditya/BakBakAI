import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  createGuestService,
  prismaGuestRepository,
  updateGuestSchema,
} from "@/modules/guests";

const guestService = createGuestService(prismaGuestRepository);

type ContactRouteParams = { contactId: string };

export const GET = withApiHandler<ContactRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { contactId } = await context.params;
  const guest = await guestService.getGuestById(actor, contactId);
  return ok(guest);
});

export const PATCH = withApiHandler<ContactRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { contactId } = await context.params;
  const input = await parseJsonBody(request, updateGuestSchema);
  const guest = await guestService.updateGuest(actor, contactId, input);
  return ok(guest);
});

export const DELETE = withApiHandler<ContactRouteParams>(async (request, context) => {
  const actor = await requireAuth(request);
  const { contactId } = await context.params;
  const guest = await guestService.deleteGuest(actor, contactId);
  return ok(guest);
});
