import { upgradeWebSocket } from "@vercel/functions";
import { getServerEnv } from "@/config/env";
import { attachCall, countOpenCalls, health, isAuthorisedPlivoStream, type SocketLike } from "@/voice-bridge/runtime";

// Plivo's bidirectional stream connects here. The URL was built by /api/voice/plivo/answer and
// carries request_uuid plus an HMAC (sig) so that only our own answer XML can open a socket.
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
// One call lasts about a minute. Keep the function alive a little longer than that.
export const maxDuration = 120;

export async function GET(request: Request): Promise<Response> {
  let env;
  try {
    env = getServerEnv();
  } catch {
    return new Response("Voice bridge is not configured", { status: 503 });
  }
  const url = new URL(request.url);
  const requestUuid = url.searchParams.get("request_uuid");
  if (!isAuthorisedPlivoStream(requestUuid, url.searchParams.get("sig"))) {
    return new Response("Unauthorized", { status: 401 });
  }

  // Count across all instances through the database, not memory.
  if ((await countOpenCalls()) >= env.VOICE_MAX_CONCURRENT_CALLS) {
    health.rejectedCalls += 1;
    return new Response("At capacity", { status: 503 });
  }

  return upgradeWebSocket(
    (ws) => attachCall(ws as unknown as SocketLike, { provider: "plivo", providerCallKey: requestUuid ?? undefined }),
    { maxPayload: 256 * 1024 }
  );
}
