import { ok, withApiHandler } from "@/lib/api-response";
import { requireAuth } from "@/modules/auth";
import {
  getCompatibilityMatrixSummary,
  listCompatibleVoices,
  validateTtsCompatibility,
} from "@/modules/voice/tts-compatibility";

export const GET = withApiHandler(async (request) => {
  await requireAuth(request);

  const params = request.nextUrl.searchParams;
  const provider = params.get("provider") ?? undefined;
  const modelId = params.get("modelId") ?? undefined;
  const languageCode = params.get("languageCode") ?? undefined;
  const voiceId = params.get("voiceId") ?? undefined;

  const summary = getCompatibilityMatrixSummary();
  const compatibleVoices = listCompatibleVoices({
    provider: provider ?? "sarvam",
    modelId: modelId ?? "bulbul:v4-flash",
    languageCode,
  });

  const validation =
    provider && modelId && voiceId
      ? validateTtsCompatibility({
          provider,
          modelId,
          voiceId,
          languageCode,
        })
      : null;

  return ok({
    ...summary,
    compatibleVoices,
    validation,
  });
});
