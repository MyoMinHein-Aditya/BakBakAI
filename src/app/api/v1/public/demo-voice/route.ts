import { NextResponse } from "next/server";
import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { validateInput } from "@/lib/validation";
import { getDemoVoiceAudio, isDemoVoiceAvailable } from "@/modules/parties/demo-voice.service";

export const dynamic = "force-dynamic";

const id = z.string().trim().min(1).max(40);
const querySchema = z.object({ occasion: id, scenario: id, language: id, line: id });

/** Public. Without a query it reports whether voice is configured; with one it returns a WAV. */
export const GET = withApiHandler(async (request) => {
  const query = Object.fromEntries(request.nextUrl.searchParams.entries());
  if (Object.keys(query).length === 0) {
    return ok({ available: isDemoVoiceAvailable() });
  }

  const wav = await getDemoVoiceAudio(validateInput(querySchema, query));
  return new NextResponse(new Uint8Array(wav), {
    status: 200,
    headers: {
      "Content-Type": "audio/wav",
      "Content-Length": String(wav.length),
      "Cache-Control": "public, max-age=86400, s-maxage=604800",
    },
  });
});
