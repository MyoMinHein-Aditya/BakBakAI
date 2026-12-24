import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody, validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  createVoiceSchema,
  createVoiceService,
  listVoicesQuerySchema,
  prismaVoiceProfileRepository,
} from "@/modules/voices";

const voiceService = createVoiceService(prismaVoiceProfileRepository);

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const query = validateInput(
    listVoicesQuerySchema,
    Object.fromEntries(request.nextUrl.searchParams.entries())
  );

  const result = await voiceService.listVoices(actor, query);
  return ok(result.items, 200, { ...result.meta });
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, createVoiceSchema);

  const voice = await voiceService.createVoice(actor, body);
  return ok(voice, 201);
});
