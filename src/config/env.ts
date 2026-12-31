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

  // Voice provider for outbound calls. `demo` never places a real call.
  // `bolna` is the live provider for now; `sarvam` is reserved for a later integration.
  VOICE_PROVIDER: z.enum(["demo", "bolna", "exotel", "plivo", "sarvam"]).default("demo"),

  // Pay-as-you-go price of one started minute of a live call, in paise, GST included. 600 = Rs 6.
  CALL_PRICE_PAISE: z.coerce.number().int().min(0).default(600),
  // Comma-separated emails that are always treated as super admins.
  SUPER_ADMIN_EMAILS: z.string().optional(),
  // Password for the first email in SUPER_ADMIN_EMAILS. If that account does not exist yet,
  // signing in with this password creates it. Keep it only in .env.local.
  SUPER_ADMIN_PASSWORD: z.string().min(8).optional(),

  // Bolna AI (live calls). Real calls need VOICE_PROVIDER=bolna, BOLNA_TELEPHONY_ENABLED=true
  // and BOLNA_API_KEY. BakBak creates the agent in the Bolna account when a campaign starts.
  BOLNA_API_KEY: z.string().min(1).optional(),
  BOLNA_BASE_URL: z.string().url().default("https://api.bolna.ai"),
  /** Optional. Use an agent you made by hand as is. Leave empty to let BakBak create one per campaign. */
  BOLNA_AGENT_ID: z.string().min(1).optional(),
  BOLNA_FROM_NUMBER: z.string().min(1).optional(),
  BOLNA_LLM_MODEL: z.string().min(1).default("gpt-5.4-mini"),
  BOLNA_TELEPHONY_PROVIDER: z
    .enum(["twilio", "plivo", "exotel", "vobiz"])
    .default("plivo"),
  BOLNA_TELEPHONY_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  BOLNA_WEBHOOK_SECRET: z.string().min(1).optional(),

  // Exotel Telephony (proposed; subject to technical validation)
  EXOTEL_ACCOUNT_SID: z.string().min(1).optional(),
  EXOTEL_API_KEY: z.string().min(1).optional(),
  EXOTEL_API_TOKEN: z.string().min(1).optional(),
  EXOTEL_SUBDOMAIN: z.string().min(1).default("api.exotel.com"),
  EXOTEL_CALLER_ID: z.string().min(1).optional(),
  EXOTEL_WEBHOOK_SECRET: z.string().min(1).optional(),
  /** ID of the Exotel flow (App Bazaar) that holds the Voicebot applet pointing at the voice bridge. */
  EXOTEL_APP_ID: z.string().min(1).optional(),
  /** Real calls through Exotel need VOICE_PROVIDER=exotel and this set to true. */
  EXOTEL_TELEPHONY_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),

  // Plivo (direct, no Bolna). Real calls need VOICE_PROVIDER=plivo and PLIVO_TELEPHONY_ENABLED=true.
  // The Auth Token is a secret: keep it in the environment, never in git or chat.
  PLIVO_AUTH_ID: z.string().min(1).optional(),
  PLIVO_AUTH_TOKEN: z.string().min(1).optional(),
  /** E.164 number Plivo calls from, for example +910000000000. */
  PLIVO_FROM_NUMBER: z.string().regex(/^\+[1-9]\d{6,14}$/).optional(),
  PLIVO_TELEPHONY_ENABLED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),

  // Sarvam voice models used by the Exotel voice bridge (SARVAM_API_KEY is above).
  SARVAM_STT_MODEL: z.string().min(1).default("saaras:v4"),
  SARVAM_TTS_MODEL: z.string().min(1).default("bulbul:v4-flash"),
  /** Bulbul speaker. Must belong to SARVAM_TTS_MODEL. Pick one on docs.sarvam.ai/voices. */
  SARVAM_TTS_SPEAKER: z.string().min(1).optional(),
  SARVAM_LLM_MODEL: z.string().min(1).default("sarvam-105b-conversations"),

  // Voice bridge (separate Node process that Exotel streams call audio to)
  VOICE_BRIDGE_PORT: z.coerce.number().int().min(1).max(65535).default(8787),
  /** Public wss:// address of the bridge, shown in the setup check. Set in the Exotel applet, not sent per call. */
  VOICE_BRIDGE_PUBLIC_URL: z.string().min(1).optional(),
  /** Where the bridge forwards Plivo's HTTP callbacks (answer, hangup). Local Next server by default. */
  VOICE_APP_ORIGIN: z.string().url().default("http://localhost:3000"),
  /** Hard limit of a call, counted from the moment the guest answers. */
  MAX_CALL_SECONDS: z.coerce.number().int().min(10).max(600).default(60),
  /** Calls the bridge talks on at once. Raise only after load testing. */
  VOICE_MAX_CONCURRENT_CALLS: z.coerce.number().int().min(1).max(500).default(5),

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
  // An empty value (a name waiting to be filled in) counts as not set.
  const cleaned = Object.fromEntries(
    Object.entries(raw).filter(([, value]) => value !== undefined && value.trim() !== "")
  );
  const result = envSchema.safeParse(cleaned);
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
