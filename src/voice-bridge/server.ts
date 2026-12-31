/**
 * Standalone voice bridge for local use (`npm run voice-bridge`, reads .env.local).
 * Exotel needs a public wss:// URL, so put a tunnel in front of it. On Vercel, the same logic
 * runs from src/app/api/voice/media/route.ts instead and this process is not needed.
 */
import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import { logger } from "@/lib/logger";
import { verifyWebCallToken } from "@/modules/voice/web-call-session";
import {
  authorizeUpgrade,
  attachBrowserWebCall,
  attachCall,
  countOpenCalls,
  getRuntime,
  health,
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
  const safePath = (request.url ?? "/").split("?")[0]?.replace(/\/t\/[^/]+/, "/t/[REDACTED]") ?? "/";
  logger.warn("Voice bridge received non-upgrade HTTP request", {
    method: request.method ?? "GET",
    path: safePath,
  });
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
  const tokenHeader = request.headers["x-voice-bridge-token"];
  const parsedUrl = (() => {
    try {
      return new URL(request.url ?? "/", "http://localhost");
    } catch {
      return null;
    }
  })();
  const safePath = (parsedUrl?.pathname ?? "/").replace(/\/t\/[^/]+/, "/t/[REDACTED]");
  const queryKeys = parsedUrl ? [...parsedUrl.searchParams.keys()] : [];
  if (parsedUrl?.pathname === "/web-call" || parsedUrl?.pathname === "/media/web-call") {
    const webToken = parsedUrl.searchParams.get("token");
    const verified = verifyWebCallToken(webToken);
    if (!verified) {
      logger.warn("Voice bridge rejected Web Call upgrade", { status: 401, path: safePath });
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    if (health.activeCalls >= env.VOICE_MAX_CONCURRENT_CALLS) {
      health.rejectedCalls += 1;
      socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
      socket.destroy();
      return;
    }
    logger.info("Voice bridge accepted Web Call upgrade", { sessionId: verified.sessionId });
    wss.handleUpgrade(request, socket, head, (ws) => attachBrowserWebCall(ws, verified));
    return;
  }

  // Plivo streams carry a signed request id in the URL; Exotel sends credentials.
  if (parsedUrl?.pathname === PLIVO_MEDIA_PATH) {
    const requestUuid = parsedUrl.searchParams.get("request_uuid");
    if (!isAuthorisedPlivoStream(requestUuid, parsedUrl.searchParams.get("sig"))) {
      logger.warn("Voice bridge rejected Plivo upgrade", { status: 401, path: safePath });
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    if (health.activeCalls >= env.VOICE_MAX_CONCURRENT_CALLS) {
      health.rejectedCalls += 1;
      socket.write("HTTP/1.1 503 Service Unavailable\r\n\r\n");
      socket.destroy();
      return;
    }
    wss.handleUpgrade(request, socket, head, (ws) =>
      attachCall(ws, { provider: "plivo", providerCallKey: requestUuid ?? undefined })
    );
    return;
  }

  const authResult = authorizeUpgrade({
    authorization: request.headers.authorization,
    requestUrl: request.url,
    tokenHeader: Array.isArray(tokenHeader) ? tokenHeader[0] : tokenHeader,
  });
  if (!authResult.authorized) {
    logger.warn("Voice bridge rejected WebSocket upgrade", {
      status: 401,
      reason: authResult.reason ?? "UNAUTHORIZED",
      path: safePath,
      queryKeys,
      hasAuthHeader: Boolean(request.headers.authorization),
      hasTokenHeader: Boolean(tokenHeader),
    });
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
  logger.info("Voice bridge accepted WebSocket upgrade", {
    path: safePath,
    queryKeys,
  });
  wss.handleUpgrade(request, socket, head, (ws) => attachCall(ws));
});

setInterval(() => void sweepOverdueCalls().catch(() => undefined), 15_000);
void sweepOverdueCalls().catch(() => undefined);

http.listen(env.VOICE_BRIDGE_PORT, () => {
  logger.info("Voice bridge listening", { port: env.VOICE_BRIDGE_PORT, maxCalls: env.VOICE_MAX_CONCURRENT_CALLS });
});

process.on("SIGTERM", () => process.exit(0));
