import { NextResponse } from "next/server";
import { z } from "zod";
import { withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import {
  generateVoicePreview,
  PREVIEW_LANGUAGES,
} from "@/modules/voices/voice-preview.service";

const voicePreviewBodySchema = z.object({
  speakerId: z.string().trim().min(1).max(100),
  languageCode: z.enum(PREVIEW_LANGUAGES),
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, voicePreviewBodySchema);

  const result = await generateVoicePreview({
    speakerId: body.speakerId,
    languageCode: body.languageCode,
    userId: actor.userId,
  });

  return new NextResponse(new Uint8Array(result.wav), {
    status: 200,
    headers: {
      "Content-Type": "audio/wav",
      "Content-Length": String(result.wav.length),
      "Cache-Control": "private, max-age=3600",
      "X-Voice-Id": result.speakerId,
      "X-Voice-Language": result.languageCode,
    },
  });
});
