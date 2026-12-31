/**
 * Standalone voice bridge for local use (`npm run voice-bridge`, reads .env.local).
 * Exotel needs a public wss:// URL, so put a tunnel in front of it. On Vercel, the same logic
 * runs from src/app/api/voice/media/route.ts instead and this process is not needed.
 */
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { logger } from "@/lib/logger";
import {
  attachCall,
  countOpenCalls,
  getRuntime,
  health,
  isAuthorisedHeader,
  isAuthorisedPlivoStream,
  percentile,
  sweepOverdueCalls,
} from "@/voice-bridge/runtime";
import { PLIVO_MEDIA_PATH } from "@/modules/telephony/plivo.adapter";
import { proxyToApp } from "@/voice-bridge/app-proxy";

let runtime: ReturnType<typeof getRuntime>;
try {
  runtime = getRuntime();
} catch (error) {
  logger.error(error instanceof Error ? error.message : "Voice bridge cannot start");
  process.exit(1);
}
const { env } = runtime;

const http = createServer((request, response) => {
  if (request.url === "/health") {
    void countOpenCalls().then((openCalls) => {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(JSON.stringify(healthReport(openCalls)));
    });
    return;
  }
  // Plivo's answer and hangup callbacks go to the app, so one tunnel can serve both.
  const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
  if (proxyToApp(env.VOICE_APP_ORIGIN, request, response, pathname)) return;
  response.writeHead(404).end();
});

export function healthReport(openCalls: number) {
  return {
    ok: true,
    uptimeSeconds: Math.round((Date.now() - health.startedAt) / 1000),
    activeCalls: health.activeCalls,
    openCallsInDatabase: openCalls,
    maxConcurrentCalls: env.VOICE_MAX_CONCURRENT_CALLS,
    totalCalls: health.totalCalls,
    rejectedCalls: health.rejectedCalls,
    failedCalls: health.failedCalls,
    maxDurationHits: health.maxDurationHits,
    sweeperHangups: health.sweeperHangups,
    timeToFirstAudioMs: {
      samples: health.timeToFirstAudioMs.length,
      p50: percentile(health.timeToFirstAudioMs, 50),
      p95: percentile(health.timeToFirstAudioMs, 95),
    },
  };
}

const wss = new WebSocketServer({ noServer: true, maxPayload: 256 * 1024 });

http.on("upgrade", (request, socket, head) => {
  const url = new URL(request.url ?? "/", "http://localhost");
  // Plivo streams carry a signed request id in the URL; Exotel sends Basic auth on the handshake.
  const plivo = url.pathname === PLIVO_MEDIA_PATH;
  const requestUuid = url.searchParams.get("request_uuid");
  const authorised = plivo
    ? isAuthorisedPlivoStream(requestUuid, url.searchParams.get("sig"))
    : isAuthorisedHeader(request.headers.authorization);
  if (!authorised) {
    socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
    socket.destroy();
    return;
  }
  if (health.activeCalls >= env.VOICE_MAX_CONCURRENT_CALLS) {
    health.rejectedCalls += 1;
    logger.warn("Voice bridge at capacity, refusing a call", { active: health.activeCalls });
    socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
    socket.destroy();
    return;
  }
  wss.handleUpgrade(request, socket, head, (ws) =>
    attachCall(ws, plivo ? { provider: "plivo", providerCallKey: requestUuid ?? undefined } : {})
  );
});

setInterval(() => void sweepOverdueCalls().catch(() => undefined), 15_000);
void sweepOverdueCalls().catch(() => undefined);

http.listen(env.VOICE_BRIDGE_PORT, () => {
  logger.info("Voice bridge listening", { port: env.VOICE_BRIDGE_PORT, maxCalls: env.VOICE_MAX_CONCURRENT_CALLS });
});

process.on("SIGTERM", () => process.exit(0));
