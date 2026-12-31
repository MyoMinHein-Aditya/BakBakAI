import { NextResponse } from "next/server";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody, validateInput } from "@/lib/validation";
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
  return NextResponse.json(
    {
      ok: true,
      data: result.items,
      voiceProvider: result.meta.voiceProvider,
      meta: result.meta,
    },
    { status: 200 }
  );
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, createVoiceSchema);

  const voice = await voiceService.createVoice(actor, body);
  return ok(voice, 201);
});
