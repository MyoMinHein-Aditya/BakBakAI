import { describe, expect, it } from "vitest";
import { z } from "zod";
import { parseEnv } from "@/config/env";
import { ValidationError } from "@/shared/errors/errors";
import { validateInput } from "@/shared/validation/validation";

describe("Phase 0 Foundation", () => {
  it("validates required environment variables via parseEnv", () => {
    const parsed = parseEnv({
      NODE_ENV: "test",
      NEXT_PUBLIC_APP_URL: "http://localhost:3000",
      DATABASE_URL: "postgresql://postgres:postgres@localhost:5432/bakbak",
      REDIS_URL: "redis://localhost:6379",
      AUTH_SECRET: "test-secret-with-at-least-16-chars",
      SARVAM_API_KEY: "test-sarvam-key",
    });

    expect(parsed.NODE_ENV).toBe("test");
    expect(parsed.SARVAM_BASE_URL).toBe("https://api.sarvam.ai");
    expect(parsed.STORAGE_PROVIDER).toBe("s3");
  });

  it("throws descriptive error when required env vars are missing", () => {
    expect(() => parseEnv({})).toThrow(/Invalid environment configuration/);
  });

  it("throws ValidationError on invalid input in validateInput", () => {
    const schema = z.object({ name: z.string().min(2) });
    expect(() => validateInput(schema, { name: "" })).toThrow(ValidationError);
  });
});
