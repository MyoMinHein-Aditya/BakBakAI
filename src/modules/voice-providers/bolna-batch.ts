import { ServiceUnavailableError } from "@/shared/errors/errors";
import type { ResolvedBolnaConfig } from "@/modules/voice-providers/provider-config";

export interface BolnaBatchContact {
  phoneE164: string;
  name?: string | null;
  guestId?: string;
}

export interface BolnaBatchCreateResult {
  batchId: string;
  state: string;
}

export interface BolnaBatchScheduleResult {
  batchId: string;
  state: string;
  scheduledAt?: string;
}

export interface BolnaBatchStatusResult {
  batchId: string;
  status: string;
  raw: Record<string, unknown>;
}

function csvCell(value: string): string {
  const escaped = value.replace(/"/g, '""');
  return /[",\r\n]/.test(escaped) ? `"${escaped}"` : escaped;
}

/**
 * Builds an official Bolna Batch API CSV payload.
 * Verified required column: `contact_number` (E.164).
 */
export function buildBolnaBatchCsv(contacts: BolnaBatchContact[]): string {
  const lines = ["contact_number,customer_name,guest_name"];
  for (const contact of contacts) {
    const name = (contact.name ?? "Guest").trim() || "Guest";
    lines.push([csvCell(contact.phoneE164), csvCell(name), csvCell(name)].join(","));
  }
  return lines.join("\n");
}

/**
 * Creates a Bolna built-in Batch Campaign via `POST /batches` (multipart/form-data).
 * Note: Creating a batch does NOT start calling until `scheduleBolnaBatch()` is called.
 */
export async function createBolnaBatch(
  config: ResolvedBolnaConfig,
  params: {
    agentId: string;
    contacts: BolnaBatchContact[];
    fromPhoneNumber?: string;
  },
  fetchImpl: typeof fetch = fetch
): Promise<BolnaBatchCreateResult> {
  if (!config.telephonyEnabled) {
    throw new ServiceUnavailableError(
      "Voice provider 'bolna' telephony is disabled (set BOLNA_TELEPHONY_ENABLED=true to enable outbound campaigns)."
    );
  }
  if (!params.agentId.trim()) {
    throw new ServiceUnavailableError(
      "No Bolna agent is provisioned for this event. Provision the event agent before launching a campaign."
    );
  }
  if (params.contacts.length === 0) {
    throw new ServiceUnavailableError("Cannot create a Bolna batch with zero eligible contacts.");
  }

  const csvContent = buildBolnaBatchCsv(params.contacts);
  const form = new FormData();
  form.append("agent_id", params.agentId.trim());
  form.append("file", new Blob([csvContent], { type: "text/csv" }), "batch.csv");

  const sender = params.fromPhoneNumber?.trim() || config.fromNumber?.trim();
  if (sender) {
    form.append("from_phone_numbers[0]", sender);
  }

  const res = await fetchImpl(`${config.baseUrl}/batches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
    },
    body: form,
  });

  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  const batchId = data && typeof data.batch_id === "string" ? data.batch_id : null;

  if (!res.ok || !batchId) {
    const detail =
      (data && typeof data.message === "string" && data.message) ||
      (data && typeof data.detail === "string" && data.detail) ||
      `Bolna batch creation failed (HTTP ${res.status})`;
    throw new ServiceUnavailableError(detail);
  }

  return {
    batchId,
    state: typeof data?.state === "string" ? data.state : "created",
  };
}

/**
 * Triggers or schedules a previously created Bolna batch via `POST /batches/{batch_id}/schedule`.
 */
export async function scheduleBolnaBatch(
  config: ResolvedBolnaConfig,
  batchId: string,
  scheduledAtIso?: string,
  fetchImpl: typeof fetch = fetch
): Promise<BolnaBatchScheduleResult> {
  const payload = scheduledAtIso ? { scheduled_at: scheduledAtIso } : undefined;
  const res = await fetchImpl(
    `${config.baseUrl}/batches/${encodeURIComponent(batchId)}/schedule`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${config.apiKey}`,
        ...(payload ? { "Content-Type": "application/json" } : {}),
      },
      ...(payload ? { body: JSON.stringify(payload) } : {}),
    }
  );

  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok) {
    const detail =
      (data && typeof data.message === "string" && data.message) ||
      (data && typeof data.detail === "string" && data.detail) ||
      `Bolna batch schedule failed (HTTP ${res.status})`;
    throw new ServiceUnavailableError(detail);
  }

  return {
    batchId,
    state: typeof data?.state === "string" ? data.state : "scheduled",
    ...(scheduledAtIso ? { scheduledAt: scheduledAtIso } : {}),
  };
}

/**
 * Fetches current status of a Bolna batch via `GET /batches/{batch_id}`.
 */
export async function getBolnaBatchStatus(
  config: ResolvedBolnaConfig,
  batchId: string,
  fetchImpl: typeof fetch = fetch
): Promise<BolnaBatchStatusResult> {
  const res = await fetchImpl(`${config.baseUrl}/batches/${encodeURIComponent(batchId)}`, {
    method: "GET",
    headers: {
      Authorization: `Bearer ${config.apiKey}`,
    },
  });

  const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  if (!res.ok || !data) {
    throw new ServiceUnavailableError(`Bolna batch status check failed (HTTP ${res.status})`);
  }

  return {
    batchId,
    status: typeof data.status === "string" ? data.status : typeof data.state === "string" ? data.state : "unknown",
    raw: data,
  };
}
