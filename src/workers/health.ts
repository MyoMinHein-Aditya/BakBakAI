import http, { type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { logger } from "@/shared/logging/logger";
import { pingRedis } from "@/infrastructure/cache/redis";

export interface WorkerHealthServerOptions {
  port?: number;
  host?: string;
}

export interface WorkerHealthController {
  server: Server;
  port: number;
  setReady: (ready: boolean) => void;
  setDraining: (draining: boolean) => void;
  isReady: () => boolean;
  isDraining: () => boolean;
  close: () => Promise<void>;
}

function sendJson(res: ServerResponse, statusCode: number, body: Record<string, unknown>): void {
  res.writeHead(statusCode, { "Content-Type": "application/json" });
  res.end(JSON.stringify(body));
}

export function resolveWorkerHealthPort(overridePort?: number): number {
  if (overridePort !== undefined) {
    return overridePort;
  }
  const raw = process.env.WORKER_HEALTH_PORT ?? process.env.PORT;
  if (!raw) {
    return 4000;
  }
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 && parsed <= 65535 ? parsed : 4000;
}

/**
 * Starts the lightweight worker HTTP health & readiness server (default port 4000).
 * - GET /health: Liveness probe (200 unless draining).
 * - GET /ready:  Readiness probe (200 only when ready, not draining, and Redis PING succeeds).
 */
export async function startWorkerHealthServer(
  options?: WorkerHealthServerOptions
): Promise<WorkerHealthController> {
  const port = resolveWorkerHealthPort(options?.port);
  const host = options?.host ?? "0.0.0.0";

  let ready = false;
  let draining = false;

  const server = http.createServer(async (req: IncomingMessage, res: ServerResponse) => {
    const method = req.method ?? "GET";
    const pathname = (req.url ?? "/").split("?")[0];

    if (method !== "GET") {
      sendJson(res, 405, { ok: false, error: "Method Not Allowed" });
      return;
    }

    if (pathname === "/health") {
      if (draining) {
        sendJson(res, 503, {
          ok: false,
          status: "draining",
          service: "bakbak-worker",
          timestamp: new Date().toISOString(),
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        status: "ok",
        service: "bakbak-worker",
        uptimeSeconds: Math.floor(process.uptime()),
        timestamp: new Date().toISOString(),
      });
      return;
    }

    if (pathname === "/ready") {
      if (draining || !ready) {
        sendJson(res, 503, {
          ok: false,
          status: draining ? "draining" : "starting",
          service: "bakbak-worker",
          timestamp: new Date().toISOString(),
        });
        return;
      }

      const redis = await pingRedis();
      if (!redis.ok) {
        sendJson(res, 503, {
          ok: false,
          status: "degraded",
          service: "bakbak-worker",
          redis,
          timestamp: new Date().toISOString(),
        });
        return;
      }

      sendJson(res, 200, {
        ok: true,
        status: "ready",
        service: "bakbak-worker",
        redis,
        timestamp: new Date().toISOString(),
      });
      return;
    }

    sendJson(res, 404, { ok: false, error: "Not Found" });
  });

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, host, () => {
      server.off("error", reject);
      resolve();
    });
  });

  const address = server.address();
  const boundPort = typeof address === "object" && address !== null ? address.port : port;

  logger.info("Worker health server listening", { host, port: boundPort });

  return {
    server,
    port: boundPort,
    setReady: (value: boolean) => {
      ready = value;
    },
    setDraining: (value: boolean) => {
      draining = value;
      if (value) {
        ready = false;
      }
    },
    isReady: () => ready,
    isDraining: () => draining,
    close: async () => {
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
      });
    },
  };
}
