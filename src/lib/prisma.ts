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
  if (globalForPrisma.prisma) {
    return globalForPrisma.prisma;
  }

  const {
    DATABASE_URL,
    BAKBAK_DB_POOLER_URL,
    BAKBAK_DATABASE_URL,
    DATABASE_SCHEMA,
    NODE_ENV,
  } = getServerEnv();
  const connectionString = BAKBAK_DB_POOLER_URL || BAKBAK_DATABASE_URL || DATABASE_URL;
  if (!connectionString) {
    throw new Error(
      "Database connection string is required (set BAKBAK_DB_POOLER_URL, BAKBAK_DATABASE_URL, or DATABASE_URL)"
    );
  }

  const isSupabase =
    connectionString.includes("supabase.co") || connectionString.includes("supabase.com");
  const requiresStrictSsl =
    connectionString.includes("sslmode=verify-full") ||
    connectionString.includes("sslmode=verify-ca");

  const adapter = new PrismaPg(
    {
      connectionString,
      max: NODE_ENV === "production" ? 5 : 10,
      idleTimeoutMillis: 20_000,
      connectionTimeoutMillis: 15_000,
      ...(isSupabase && !requiresStrictSsl ? { ssl: { rejectUnauthorized: false } } : {}),
    },
    // BakBak shares a Postgres database with other apps, so its tables live in their own schema.
    DATABASE_SCHEMA ? { schema: DATABASE_SCHEMA } : undefined
  );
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
