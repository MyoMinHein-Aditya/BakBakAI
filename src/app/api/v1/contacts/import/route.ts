import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  createGuestService,
  importContactsSchema,
  prismaGuestRepository,
} from "@/modules/guests";

const guestService = createGuestService(prismaGuestRepository);

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const input = await parseJsonBody(request, importContactsSchema);
  const result = await guestService.importContactsCsv(actor, input);
  return ok(result, 200);
});
