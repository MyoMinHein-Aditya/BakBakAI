import { PrismaPg } from "@prisma/adapter-pg";
import { PrismaClient } from "@prisma/client";
import { getServerEnv } from "@/config/env";

const globalForPrisma = globalThis as unknown as {
  prisma: PrismaClient | undefined;
};

/**
 * Lazily creates and caches the PrismaClient singleton using Prisma 7's `@prisma/adapter-pg`.
 * Deferring instantiation avoids build-time failures when runtime `DATABASE_URL` is absent.
 */
export function getPrisma(): PrismaClient {
  const existing = globalForPrisma.prisma;
  const hasLatestModels =
    existing !== undefined &&
    "rateCard" in existing &&
    "callUsageRecord" in existing &&
    "ledgerTransaction" in existing &&
    "invoice" in existing &&
    "paymentRecord" in existing;

  if (existing && hasLatestModels) {
    return existing;
  }

  const { DATABASE_URL, NODE_ENV } = getServerEnv();
  const adapter = new PrismaPg({ connectionString: DATABASE_URL });
  const client = new PrismaClient({
    adapter,
    log: NODE_ENV === "development" ? ["warn", "error"] : ["error"],
  });

  globalForPrisma.prisma = client;

  return client;
}

/**
 * Lazy proxy delegating property access to `getPrisma()` so modules can import `prisma`
 * without triggering eager database client construction during `next build`.
 */
export const prisma: PrismaClient = new Proxy({} as PrismaClient, {
  get(_target, prop, receiver) {
    const client = getPrisma();
    const value = Reflect.get(client, prop, receiver);
    return typeof value === "function" ? value.bind(client) : value;
  },
});
