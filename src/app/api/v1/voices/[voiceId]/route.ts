import { ok, withApiHandler } from "@/shared/api/api-response";
import { ValidationError } from "@/shared/errors/errors";
import { parseJsonBody } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";
import {
  createVoiceService,
  prismaVoiceProfileRepository,
  updateVoiceSchema,
} from "@/modules/voices";

const voiceService = createVoiceService(prismaVoiceProfileRepository);

function getVoiceId(params: { voiceId?: string }): string {
  const voiceId = params.voiceId?.trim();
  if (!voiceId) {
    throw new ValidationError("voiceId route parameter is required");
  }
  return voiceId;
}

export const GET = withApiHandler<{ voiceId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const voiceId = getVoiceId(await context.params);

  const voice = await voiceService.getVoiceById(actor, voiceId);
  return ok(voice);
});

export const PATCH = withApiHandler<{ voiceId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const voiceId = getVoiceId(await context.params);
  const body = await parseJsonBody(request, updateVoiceSchema);

  const updated = await voiceService.updateVoice(actor, voiceId, body);
  return ok(updated);
});

export const DELETE = withApiHandler<{ voiceId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const voiceId = getVoiceId(await context.params);

  const result = await voiceService.deleteVoice(actor, voiceId);
  return ok(result);
});
