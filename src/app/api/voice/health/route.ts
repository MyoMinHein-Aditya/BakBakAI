import { getServerEnv } from "@/config/env";
import { countOpenCalls } from "@/voice-bridge/runtime";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** Health signals for a future alert system. Counts come from the database, so they hold across instances. */
export async function GET(): Promise<Response> {
  const env = getServerEnv();
  const openCalls = await countOpenCalls();
  return Response.json({
    ok: true,
    openCalls,
    maxConcurrentCalls: env.VOICE_MAX_CONCURRENT_CALLS,
    atCapacity: openCalls >= env.VOICE_MAX_CONCURRENT_CALLS,
    maxCallSeconds: env.MAX_CALL_SECONDS,
    configured: {
      exotel: Boolean(env.EXOTEL_ACCOUNT_SID && env.EXOTEL_API_KEY && env.EXOTEL_API_TOKEN && env.EXOTEL_APP_ID),
      sarvamSpeaker: Boolean(env.SARVAM_TTS_SPEAKER),
    },
  });
}
