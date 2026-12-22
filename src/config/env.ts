import { z } from "zod";

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NEXT_PUBLIC_APP_URL: z.string().url(),
  WORKER_HEALTH_URL: z.string().url().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  // PostgreSQL
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_URL: z.string().min(1).optional(),

  // Redis
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),

  // Authentication
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  AUTH_URL: z.string().url().optional(),
  AUTH_GOOGLE_ID: z.string().min(1).optional(),
  AUTH_GOOGLE_SECRET: z.string().min(1).optional(),

  // Sarvam AI
  SARVAM_API_KEY: z.string().min(1, "SARVAM_API_KEY is required"),
  SARVAM_BASE_URL: z.string().url().default("https://api.sarvam.ai"),

  // Exotel Telephony (proposed; subject to technical validation)
  EXOTEL_ACCOUNT_SID: z.string().min(1).optional(),
  EXOTEL_API_KEY: z.string().min(1).optional(),
  EXOTEL_API_TOKEN: z.string().min(1).optional(),
  EXOTEL_SUBDOMAIN: z.string().min(1).default("api.exotel.com"),
  EXOTEL_CALLER_ID: z.string().min(1).optional(),
  EXOTEL_WEBHOOK_SECRET: z.string().min(1).optional(),

  // Object Storage
  STORAGE_PROVIDER: z.enum(["s3", "r2", "vercel-blob"]).default("s3"),
  STORAGE_BUCKET: z.string().min(1).optional(),
  STORAGE_REGION: z.string().min(1).optional(),
  STORAGE_ENDPOINT: z.string().url().optional(),
  STORAGE_ACCESS_KEY_ID: z.string().min(1).optional(),
  STORAGE_SECRET_ACCESS_KEY: z.string().min(1).optional(),
});

export type ServerEnv = z.infer<typeof envSchema>;

/**
 * Validates an environment record against `envSchema`.
 * Throws a descriptive error listing invalid or missing keys.
 */
export function parseEnv(raw: Record<string, string | undefined>): ServerEnv {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const issues = result.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${issues}`);
  }
  return result.data;
}

let cachedEnv: ServerEnv | null = null;

/**
 * Returns validated server environment variables, caching after first parse.
 */
export function getServerEnv(): ServerEnv {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}
