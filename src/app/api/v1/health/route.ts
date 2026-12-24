import { ok, withApiHandler } from "@/shared/api/api-response";
import { logger } from "@/shared/logging/logger";
import { prisma } from "@/infrastructure/database/prisma";
import { pingRedis } from "@/infrastructure/cache/redis";

type CheckStatus = "ok" | "error";

async function checkPostgres(): Promise<CheckStatus> {
  try {
    await prisma.$queryRaw`SELECT 1`;
    return "ok";
  } catch (err) {
    logger.warn("Readiness check failed for PostgreSQL", {
      errorName: err instanceof Error ? err.name : "UnknownError",
    });
    return "error";
  }
}

async function checkRedis(): Promise<CheckStatus> {
  const result = await pingRedis();
  if (!result.ok) {
    logger.warn("Readiness check failed for Redis");
    return "error";
  }
  return "ok";
}

export const GET = withApiHandler(async () => {
  const [postgres, redis] = await Promise.all([checkPostgres(), checkRedis()]);
  const isHealthy = postgres === "ok" && redis === "ok";

  return ok(
    {
      status: isHealthy ? "ok" : "degraded",
      service: "bakbak-web",
      timestamp: new Date().toISOString(),
      checks: {
        postgres,
        redis,
      },
    },
    isHealthy ? 200 : 503
  );
});
