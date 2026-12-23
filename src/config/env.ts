import { z } from "zod";

/**
 * Treats empty/whitespace-only environment variable values (e.g. `FOO=""` in `.env.local`)
 * as `undefined` so optional keys do not crash Zod `.min(1)` validation.
 */
const optionalString = z.preprocess(
  (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
  z.string().min(1).optional()
);

export const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  NEXT_PUBLIC_APP_URL: z.string().url(),
  WORKER_HEALTH_URL: z.string().url().optional(),
  LOG_LEVEL: z.enum(["debug", "info", "warn", "error"]).default("info"),

  // PostgreSQL
  DATABASE_URL: z.string().min(1, "DATABASE_URL is required"),
  DIRECT_URL: optionalString,

  // Redis
  REDIS_URL: z.string().min(1, "REDIS_URL is required"),

  // Authentication
  AUTH_SECRET: z.string().min(32, "AUTH_SECRET must be at least 32 characters"),
  AUTH_URL: z.string().url().optional(),
  AUTH_GOOGLE_ID: optionalString,
  AUTH_GOOGLE_SECRET: optionalString,

  // Active Voice Provider Switch (developer-controlled, never exposed to customers)
  VOICE_PROVIDER: z.enum(["bolna", "sarvam", "demo"]).default("demo"),

  // Bolna AI (active local testing / demo provider)
  BOLNA_API_KEY: optionalString,
  BOLNA_BASE_URL: z.string().url().default("https://api.bolna.ai"),
  BOLNA_AGENT_ID: optionalString,
  BOLNA_FROM_NUMBER: optionalString,
  BOLNA_TELEPHONY_ENABLED: z.enum(["true", "false"]).default("false"),
  BOLNA_WEBHOOK_SECRET: optionalString,
  BOLNA_VOICE_ADULT_MALE: optionalString,
  BOLNA_VOICE_ADULT_FEMALE: optionalString,
  BOLNA_VOICE_CHILD_MALE: optionalString,
  BOLNA_VOICE_CHILD_FEMALE: optionalString,
  BOLNA_VOICE_CUSTOM: optionalString,

  // Sarvam AI (future interchangeable provider)
  SARVAM_API_KEY: optionalString,
  SARVAM_BASE_URL: z.string().url().default("https://api.sarvam.ai"),
  SARVAM_TELEPHONY_ENABLED: z.enum(["true", "false"]).default("false"),
  SARVAM_VOICE_ADULT_MALE: optionalString,
  SARVAM_VOICE_ADULT_FEMALE: optionalString,
  SARVAM_VOICE_CHILD_MALE: optionalString,
  SARVAM_VOICE_CHILD_FEMALE: optionalString,
  SARVAM_VOICE_CUSTOM: optionalString,

  // Exotel Telephony (proposed; subject to technical validation)
  EXOTEL_ACCOUNT_SID: optionalString,
  EXOTEL_API_KEY: optionalString,
  EXOTEL_API_TOKEN: optionalString,
  EXOTEL_SUBDOMAIN: z.string().min(1).default("api.exotel.com"),
  EXOTEL_CALLER_ID: optionalString,
  EXOTEL_WEBHOOK_SECRET: optionalString,

  // Object Storage
  STORAGE_PROVIDER: z.enum(["s3", "r2", "vercel-blob"]).default("s3"),
  STORAGE_BUCKET: optionalString,
  STORAGE_REGION: optionalString,
  STORAGE_ENDPOINT: z.preprocess(
    (value) => (typeof value === "string" && value.trim() === "" ? undefined : value),
    z.string().url().optional()
  ),
  STORAGE_ACCESS_KEY_ID: optionalString,
  STORAGE_SECRET_ACCESS_KEY: optionalString,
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
