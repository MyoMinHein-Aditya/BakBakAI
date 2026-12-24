import { getCorrelationId } from "@/shared/logging/request-context";

type LogLevel = "debug" | "info" | "warn" | "error";

const LOG_LEVEL_PRIORITY: Record<LogLevel, number> = {
  debug: 0,
  info: 1,
  warn: 2,
  error: 3,
};

const REDACTED_KEYS = new Set([
  "password",
  "token",
  "secret",
  "authorization",
  "apikey",
  "api_key",
  "phone",
  "phonee164",
  "transcript",
  "guestname",
  "email",
  "recordingurl",
  "cookie",
  "ipaddress",
  "useragent",
]);

function getConfiguredLogLevel(): LogLevel {
  const raw = process.env.LOG_LEVEL?.toLowerCase();
  if (raw === "debug" || raw === "info" || raw === "warn" || raw === "error") {
    return raw;
  }
  return "info";
}

function redactValue(key: string, value: unknown, seen: WeakSet<object>): unknown {
  if (REDACTED_KEYS.has(key.toLowerCase())) {
    return "[REDACTED]";
  }
  if (Array.isArray(value)) {
    if (seen.has(value)) {
      return "[Circular]";
    }
    seen.add(value);
    return value.map((item) => redactObject(item, seen));
  }
  if (value !== null && typeof value === "object") {
    return redactObject(value, seen);
  }
  return value;
}

function redactObject(input: unknown, seen = new WeakSet<object>()): unknown {
  if (input === null || typeof input !== "object") {
    return input;
  }
  if (seen.has(input)) {
    return "[Circular]";
  }
  seen.add(input);

  if (Array.isArray(input)) {
    return input.map((item) => redactObject(item, seen));
  }

  if (input instanceof Error) {
    return {
      name: input.name,
      message: input.message,
    };
  }

  const result: Record<string, unknown> = {};
  for (const [key, val] of Object.entries(input as Record<string, unknown>)) {
    result[key] = redactValue(key, val, seen);
  }
  return result;
}

function safeSerialize(entry: Record<string, unknown>): string {
  try {
    return JSON.stringify(entry);
  } catch {
    return JSON.stringify({
      timestamp: entry.timestamp,
      level: entry.level,
      message: entry.message,
      correlationId: entry.correlationId,
      serializationError: "Failed to serialize log context",
    });
  }
}

function writeLog(level: LogLevel, message: string, context?: Record<string, unknown>): void {
  const configuredLevel = getConfiguredLogLevel();
  if (LOG_LEVEL_PRIORITY[level] < LOG_LEVEL_PRIORITY[configuredLevel]) {
    return;
  }

  const correlationId = getCorrelationId();

  const entry: Record<string, unknown> = {
    timestamp: new Date().toISOString(),
    level,
    ...(correlationId ? { correlationId } : {}),
    message,
    ...(context ? { context: redactObject(context) } : {}),
  };

  const serialized = safeSerialize(entry);
  if (level === "error") {
    console.error(serialized);
  } else if (level === "warn") {
    console.warn(serialized);
  } else {
    console.log(serialized);
  }
}

export const logger = {
  debug: (message: string, context?: Record<string, unknown>) => writeLog("debug", message, context),
  info: (message: string, context?: Record<string, unknown>) => writeLog("info", message, context),
  warn: (message: string, context?: Record<string, unknown>) => writeLog("warn", message, context),
  error: (message: string, context?: Record<string, unknown>) => writeLog("error", message, context),
};
