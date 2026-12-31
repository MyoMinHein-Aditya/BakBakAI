export type MonitoringSeverity = "client_error" | "server_error";

export interface ApiErrorEvent {
  id: string;
  requestId: string;
  endpoint: string;
  method: string;
  statusCode: number;
  severity: MonitoringSeverity;
  errorCategory: string;
  safeMessage: string;
  module: string;
  timestamp: string;
  resolved: boolean;
}

const MAX_EVENTS = 200;
const errorBuffer: ApiErrorEvent[] = [];

function inferModule(endpoint: string): string {
  if (endpoint.includes("/super-admin/organizations")) return "organizations";
  if (endpoint.includes("/super-admin/billing") || endpoint.includes("/super-admin/invoices")) {
    return "billing";
  }
  if (endpoint.includes("/super-admin/provider-costs")) return "provider-costs";
  if (endpoint.includes("/super-admin/monitoring") || endpoint.includes("/super-admin/audit-logs")) {
    return "monitoring";
  }
  if (endpoint.includes("/super-admin/auth") || endpoint.includes("/auth/")) return "auth";
  if (endpoint.includes("/super-admin/test-")) return "test-environment";
  if (endpoint.includes("/webhooks/")) return "webhooks";
  if (endpoint.includes("/campaigns")) return "campaigns";
  if (endpoint.includes("/voice")) return "voice-bridge";
  return "platform-api";
}

function redactSafeMessage(message: string): string {
  return message
    .replace(/postgres(?:ql)?:\/\/\S+/gi, "[REDACTED_URI]")
    .replace(/redis:\/\/\S+/gi, "[REDACTED_URI]")
    .replace(/Bearer\s+[A-Za-z0-9\-._~+/]+=*/gi, "Bearer [REDACTED]")
    .slice(0, 240);
}

export function recordApiErrorEvent(input: {
  requestId: string;
  endpoint: string;
  method: string;
  statusCode: number;
  errorCategory: string;
  message: string;
}): void {
  if (input.statusCode < 400) return;
  const event: ApiErrorEvent = {
    id: `err_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    requestId: input.requestId,
    endpoint: input.endpoint,
    method: input.method,
    statusCode: input.statusCode,
    severity: input.statusCode >= 500 ? "server_error" : "client_error",
    errorCategory: input.errorCategory,
    safeMessage: redactSafeMessage(input.message),
    module: inferModule(input.endpoint),
    timestamp: new Date().toISOString(),
    resolved: false,
  };
  errorBuffer.unshift(event);
  if (errorBuffer.length > MAX_EVENTS) {
    errorBuffer.length = MAX_EVENTS;
  }
}

export function listApiErrorEvents(filters?: {
  severity?: string;
  module?: string;
  statusCode?: number;
  from?: Date;
  to?: Date;
}): ApiErrorEvent[] {
  return errorBuffer.filter((ev) => {
    if (filters?.severity && filters.severity !== "ALL" && ev.severity !== filters.severity) {
      return false;
    }
    if (filters?.module && filters.module !== "ALL" && ev.module !== filters.module) {
      return false;
    }
    if (filters?.statusCode && ev.statusCode !== filters.statusCode) {
      return false;
    }
    if (filters?.from && new Date(ev.timestamp) < filters.from) {
      return false;
    }
    if (filters?.to && new Date(ev.timestamp) > filters.to) {
      return false;
    }
    return true;
  });
}

export function clearApiErrorEventsForTest(): void {
  errorBuffer.length = 0;
}
