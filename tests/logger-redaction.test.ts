import { afterEach, describe, expect, it, vi } from "vitest";
import { logger } from "@/shared/logging/logger";

describe("logger JSON format and PII/secret redaction", () => {
  const originalLogLevel = process.env.LOG_LEVEL;

  afterEach(() => {
    vi.restoreAllMocks();
    if (originalLogLevel === undefined) {
      delete process.env.LOG_LEVEL;
    } else {
      process.env.LOG_LEVEL = originalLogLevel;
    }
  });

  it("outputs valid JSON with timestamp, level, and message for all log levels", () => {
    process.env.LOG_LEVEL = "debug";
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    logger.debug("debug message");
    logger.info("info message");
    logger.warn("warn message");
    logger.error("error message");

    expect(logSpy).toHaveBeenCalledTimes(2);
    expect(warnSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy).toHaveBeenCalledTimes(1);

    const entries = [
      JSON.parse(String(logSpy.mock.calls[0]?.[0])),
      JSON.parse(String(logSpy.mock.calls[1]?.[0])),
      JSON.parse(String(warnSpy.mock.calls[0]?.[0])),
      JSON.parse(String(errorSpy.mock.calls[0]?.[0])),
    ];

    expect(entries.map((e) => e.level)).toEqual(["debug", "info", "warn", "error"]);
    expect(entries.map((e) => e.message)).toEqual([
      "debug message",
      "info message",
      "warn message",
      "error message",
    ]);

    for (const entry of entries) {
      expect(typeof entry.timestamp).toBe("string");
      expect(Number.isNaN(Date.parse(entry.timestamp))).toBe(false);
      expect(entry.context).toBeUndefined();
    }
  });

  it("redacts top-level sensitive keys case-insensitively while preserving safe fields", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    logger.info("auth attempt", {
      userId: "user_123",
      password: "super-secret-password",
      token: "jwt-token-value",
      secret: "hmac-secret-value",
      Authorization: "Bearer abc.def.ghi",
      apiKey: "sarvam-key-123",
      api_key: "exotel-key-456",
      phone: "9876543210",
      phoneE164: "+919876543210",
      transcript: "Namaste, I will attend the wedding.",
      attempt: 1,
    });

    const parsed = JSON.parse(String(logSpy.mock.calls[0]?.[0]));

    expect(parsed.context).toEqual({
      userId: "user_123",
      password: "[REDACTED]",
      token: "[REDACTED]",
      secret: "[REDACTED]",
      Authorization: "[REDACTED]",
      apiKey: "[REDACTED]",
      api_key: "[REDACTED]",
      phone: "[REDACTED]",
      phoneE164: "[REDACTED]",
      transcript: "[REDACTED]",
      attempt: 1,
    });
  });

  it("recursively redacts sensitive keys inside nested objects and arrays", () => {
    const logSpy = vi.spyOn(console, "log").mockImplementation(() => {});

    logger.info("campaign dispatch", {
      campaignId: "cmp_01",
      providerConfig: {
        endpoint: "https://api.sarvam.ai",
        credentials: {
          apiKey: "secret-sarvam-key",
          secret: "webhook-signing-secret",
          token: "bearer-token",
        },
        headers: {
          authorization: "Basic dXNlcjpwYXNz",
        },
      },
      guests: [
        {
          guestId: "gst_1",
          name: "Asha",
          phone: "9876543210",
          phoneE164: "+919876543210",
          call: {
            status: "COMPLETED",
            transcript: "Yes, two of us will come.",
          },
        },
        {
          guestId: "gst_2",
          name: "Vikram",
          phoneE164: "+919811112222",
          auth: {
            password: "guest-pin-password",
          },
        },
      ],
    });

    const parsed = JSON.parse(String(logSpy.mock.calls[0]?.[0]));

    expect(parsed.context).toEqual({
      campaignId: "cmp_01",
      providerConfig: {
        endpoint: "https://api.sarvam.ai",
        credentials: {
          apiKey: "[REDACTED]",
          secret: "[REDACTED]",
          token: "[REDACTED]",
        },
        headers: {
          authorization: "[REDACTED]",
        },
      },
      guests: [
        {
          guestId: "gst_1",
          name: "Asha",
          phone: "[REDACTED]",
          phoneE164: "[REDACTED]",
          call: {
            status: "COMPLETED",
            transcript: "[REDACTED]",
          },
        },
        {
          guestId: "gst_2",
          name: "Vikram",
          phoneE164: "[REDACTED]",
          auth: {
            password: "[REDACTED]",
          },
        },
      ],
    });
  });

  it("redacts an entire array or nested object when the key itself is sensitive", () => {
    const warnSpy = vi.spyOn(console, "warn").mockImplementation(() => {});

    logger.warn("sensitive payload", {
      transcript: ["line 1", "line 2"],
      token: { access: "abc", refresh: "def" },
      safeList: ["item-a", "item-b"],
    });

    const parsed = JSON.parse(String(warnSpy.mock.calls[0]?.[0]));

    expect(parsed.context).toEqual({
      transcript: "[REDACTED]",
      token: "[REDACTED]",
      safeList: ["item-a", "item-b"],
    });
  });
});
