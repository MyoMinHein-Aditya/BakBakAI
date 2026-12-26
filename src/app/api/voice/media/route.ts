import { upgradeWebSocket } from "@vercel/functions";
import { getServerEnv } from "@/config/env";
import { attachCall, authorizeUpgrade, countOpenCalls, health, type SocketLike } from "@/voice-bridge/runtime";

// Exotel's Voicebot applet connects here: wss://<your-domain>/api/voice/media?sample-rate=16000&token=<STREAM_TOKEN>
// Needs `vc dev` locally (next dev cannot upgrade WebSockets) or a Vercel deployment.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// One call lasts about a minute. Keep the function alive a little longer than that.
export const maxDuration = 120;

export async function GET(request: Request): Promise<Response> {
  let env;
  try {
    env = getServerEnv();
    const auth = authorizeUpgrade({
      authorization: request.headers.get("authorization"),
      requestUrl: request.url,
      tokenHeader: request.headers.get("x-voice-bridge-token"),
    });
    if (!auth.authorized) {
      return new Response("Unauthorized", { status: 401 });
    }
  } catch {
    return new Response("Voice bridge is not configured", { status: 503 });
  }

  // Count across all instances through the database, not memory.
  if ((await countOpenCalls()) >= env.VOICE_MAX_CONCURRENT_CALLS) {
    health.rejectedCalls += 1;
    return new Response("At capacity", { status: 503 });
  }

  return upgradeWebSocket((ws) => attachCall(ws as unknown as SocketLike), { maxPayload: 256 * 1024 });
}
