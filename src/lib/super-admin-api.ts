export type SuperAdminErrorKind =
  | "auth_expired"
  | "forbidden"
  | "server_error"
  | "network_error"
  | "malformed_response"
  | "http_error";

export class SuperAdminApiError extends Error {
  readonly kind: SuperAdminErrorKind;
  readonly statusCode?: number;

  constructor(kind: SuperAdminErrorKind, message: string, statusCode?: number) {
    super(message);
    this.name = "SuperAdminApiError";
    this.kind = kind;
    this.statusCode = statusCode;
  }
}

export function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === "AbortError") ||
    (err instanceof Error && err.name === "AbortError")
  );
}

export function classifySuperAdminError(err: unknown): {
  kind: SuperAdminErrorKind;
  message: string;
  statusCode?: number;
} {
  if (err instanceof SuperAdminApiError) {
    return { kind: err.kind, message: err.message, statusCode: err.statusCode };
  }
  if (err instanceof Error) {
    return { kind: "network_error", message: err.message || "Request failed" };
  }
  return { kind: "network_error", message: "An unexpected error occurred" };
}

export interface LatestRequestGuard {
  next: () => {
    requestId: number;
    signal: AbortSignal | undefined;
    isLatest: () => boolean;
  };
  abort: () => void;
}

export function createLatestRequestGuard(): LatestRequestGuard {
  let currentId = 0;
  let activeController: AbortController | null = null;

  return {
    next() {
      if (activeController) {
        activeController.abort();
      }
      currentId += 1;
      const requestId = currentId;
      activeController = typeof AbortController !== "undefined" ? new AbortController() : null;
      return {
        requestId,
        signal: activeController?.signal,
        isLatest: () => requestId === currentId,
      };
    },
    abort() {
      currentId += 1;
      if (activeController) {
        activeController.abort();
        activeController = null;
      }
    },
  };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function asNumber(value: unknown, fallback = 0): number {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asNullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function asString(value: unknown, fallback = ""): string {
  return typeof value === "string" ? value : fallback;
}

function asNullableString(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function asBoolean(value: unknown, fallback = false): boolean {
  return typeof value === "boolean" ? value : fallback;
}

/**
 * Normalizes an array field:
 * - If array: returns it.
 * - If null or undefined: returns [].
 * - If any other non-array type (e.g., string, number, object): throws malformed_response.
 */
function normalizeArrayField<T>(
  value: unknown,
  fieldName: string,
  endpoint: string,
  mapItem?: (item: unknown) => T
): T[] {
  if (value === undefined || value === null) {
    return [];
  }
  if (!Array.isArray(value)) {
    console.error(`[SuperAdmin] Malformed collection "${fieldName}" from ${endpoint}`, { value });
    throw new SuperAdminApiError(
      "malformed_response",
      `Unexpected response format: "${fieldName}" must be a list.`
    );
  }
  return mapItem ? value.map(mapItem) : (value as T[]);
}

function requireObjectField(
  parent: Record<string, unknown>,
  fieldName: string,
  endpoint: string
): Record<string, unknown> {
  const val = parent[fieldName];
  if (!isPlainObject(val)) {
    console.error(`[SuperAdmin] Missing or malformed object "${fieldName}" from ${endpoint}`, {
      value: val,
    });
    throw new SuperAdminApiError(
      "malformed_response",
      `Unexpected response format: missing "${fieldName}".`
    );
  }
  return val;
}

export async function fetchSuperAdminJson<T>(
  url: string,
  normalizer: (data: Record<string, unknown>, endpoint: string) => T,
  options?: {
    signal?: AbortSignal;
    onAuthExpired?: () => void;
    fetchImpl?: typeof fetch;
  }
): Promise<T> {
  const doFetch = options?.fetchImpl ?? fetch;
  let res: Response;
  try {
    res = await doFetch(url, {
      credentials: "same-origin",
      signal: options?.signal,
    });
  } catch (err) {
    if (isAbortError(err)) throw err;
    throw new SuperAdminApiError(
      "network_error",
      err instanceof Error ? err.message : "Network error while contacting server."
    );
  }

  if (res.status === 401) {
    options?.onAuthExpired?.();
    throw new SuperAdminApiError(
      "auth_expired",
      "Your Super Admin session has expired. Please sign in again.",
      401
    );
  }

  if (res.status === 403) {
    throw new SuperAdminApiError(
      "forbidden",
      "You do not have Super Admin permission to access this resource.",
      403
    );
  }

  let json: unknown;
  try {
    json = await res.json();
  } catch {
    if (!res.ok) {
      throw new SuperAdminApiError(
        res.status >= 500 ? "server_error" : "http_error",
        `Request failed with HTTP ${res.status}.`,
        res.status
      );
    }
    console.error(`[SuperAdmin] Non-JSON response from ${url}`, { status: res.status });
    throw new SuperAdminApiError(
      "malformed_response",
      "Unexpected response format from server."
    );
  }

  if (!isPlainObject(json)) {
    console.error(`[SuperAdmin] Malformed JSON root from ${url}`, { json });
    throw new SuperAdminApiError(
      "malformed_response",
      "Unexpected response format from server."
    );
  }

  if (!res.ok || json.ok !== true) {
    const errObj = isPlainObject(json.error) ? json.error : null;
    const message =
      asString(errObj?.message) || `Request failed with HTTP ${res.status}.`;
    throw new SuperAdminApiError(
      res.status >= 500 ? "server_error" : "http_error",
      message,
      res.status
    );
  }

  if (!isPlainObject(json.data)) {
    console.error(`[SuperAdmin] Missing or malformed data payload from ${url}`, { json });
    throw new SuperAdminApiError(
      "malformed_response",
      "Unexpected response format: missing data payload."
    );
  }

  return normalizer(json.data, url);
}

// ============================================================================
// Typed Contracts & Normalizers for all Super Admin Sections
// ============================================================================

export interface OverviewData {
  counts: {
    totalOrganizations: number;
    activeOrganizations: number;
    inactiveOrganizations: number;
    suspendedOrganizations: number;
    recentlyActiveOrganizations: number;
  };
  aggregateUsage: {
    totalRegisteredUsers: number;
    totalEvents: number;
    totalCampaigns: number;
    totalCalls: number;
    successfulCalls: number;
    failedCalls: number;
    pendingCalls: number;
    totalCallDurationSeconds: number;
    totalBilledPaise: number;
    pendingPaymentsCount: number;
    pendingPaymentsPaise: number;
    totalWalletBalancePaise: number;
  };
  providerCostSummary?: {
    recordCount: number;
    estimatedProviderCostPaise: number | null;
    reconciledProviderCostPaise: number | null;
    customerChargePaise: number | null;
  };
  systemHealth?: {
    nextjs: string;
    postgres: string;
    redis: string;
    recentErrorsCount: number;
  };
  recentCriticalAlerts: Array<{
    id: string;
    requestId: string;
    endpoint: string;
    statusCode: number;
    safeMessage: string;
    module: string;
    timestamp: string;
  }>;
  dailySeries: Array<{
    date: string;
    calls: number;
    completed: number;
    failed: number;
    durationSeconds: number;
  }>;
  recentOrganizations: Array<{
    id: string;
    name: string;
    status: string;
    billingStatus?: string;
    serviceEnabled?: boolean;
    lastActiveAt: string | null;
    createdAt: string;
    ownerEmail: string | null;
    walletBalancePaise: number;
    memberCount: number;
    eventsCount: number;
  }>;
}

export function normalizeOverviewData(
  data: Record<string, unknown>,
  endpoint: string
): OverviewData {
  const counts = requireObjectField(data, "counts", endpoint);
  const usage = requireObjectField(data, "aggregateUsage", endpoint);
  const pcs = isPlainObject(data.providerCostSummary) ? data.providerCostSummary : null;
  const sys = isPlainObject(data.systemHealth) ? data.systemHealth : null;

  return {
    counts: {
      totalOrganizations: asNumber(counts.totalOrganizations),
      activeOrganizations: asNumber(counts.activeOrganizations),
      inactiveOrganizations: asNumber(counts.inactiveOrganizations),
      suspendedOrganizations: asNumber(counts.suspendedOrganizations),
      recentlyActiveOrganizations: asNumber(counts.recentlyActiveOrganizations),
    },
    aggregateUsage: {
      totalRegisteredUsers: asNumber(usage.totalRegisteredUsers),
      totalEvents: asNumber(usage.totalEvents),
      totalCampaigns: asNumber(usage.totalCampaigns),
      totalCalls: asNumber(usage.totalCalls),
      successfulCalls: asNumber(usage.successfulCalls),
      failedCalls: asNumber(usage.failedCalls),
      pendingCalls: asNumber(usage.pendingCalls),
      totalCallDurationSeconds: asNumber(usage.totalCallDurationSeconds),
      totalBilledPaise: asNumber(usage.totalBilledPaise),
      pendingPaymentsCount: asNumber(usage.pendingPaymentsCount),
      pendingPaymentsPaise: asNumber(usage.pendingPaymentsPaise),
      totalWalletBalancePaise: asNumber(usage.totalWalletBalancePaise),
    },
    providerCostSummary: pcs
      ? {
          recordCount: asNumber(pcs.recordCount),
          estimatedProviderCostPaise: asNullableNumber(pcs.estimatedProviderCostPaise),
          reconciledProviderCostPaise: asNullableNumber(pcs.reconciledProviderCostPaise),
          customerChargePaise: asNullableNumber(pcs.customerChargePaise),
        }
      : undefined,
    systemHealth: sys
      ? {
          nextjs: asString(sys.nextjs, "unknown"),
          postgres: asString(sys.postgres, "unknown"),
          redis: asString(sys.redis, "unknown"),
          recentErrorsCount: asNumber(sys.recentErrorsCount),
        }
      : undefined,
    recentCriticalAlerts: normalizeArrayField(
      data.recentCriticalAlerts,
      "recentCriticalAlerts",
      endpoint
    ),
    dailySeries: normalizeArrayField(data.dailySeries, "dailySeries", endpoint),
    recentOrganizations: normalizeArrayField(
      data.recentOrganizations,
      "recentOrganizations",
      endpoint
    ),
  };
}

export interface OrganizationItem {
  id: string;
  name: string;
  status: "ACTIVE" | "INACTIVE" | "SUSPENDED";
  billingStatus: string;
  serviceEnabled: boolean;
  createdAt: string;
  lastActiveAt: string | null;
  ownerEmail: string | null;
  ownerName: string | null;
  walletBalancePaise: number;
  memberCount: number;
  aggregateUsage: {
    eventsCount: number;
    campaignsCount: number;
    callsCount: number;
  };
}

export interface OrganizationsListResponse {
  items: OrganizationItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export function normalizeOrganizationsList(
  data: Record<string, unknown>,
  endpoint: string
): OrganizationsListResponse {
  const pagination = isPlainObject(data.pagination) ? data.pagination : {};
  const items = normalizeArrayField<OrganizationItem>(data.items, "items", endpoint, (raw) => {
    const obj = isPlainObject(raw) ? raw : {};
    const agg = isPlainObject(obj.aggregateUsage) ? obj.aggregateUsage : {};
    const rawStatus = asString(obj.status, "ACTIVE");
    const status: "ACTIVE" | "INACTIVE" | "SUSPENDED" =
      rawStatus === "ACTIVE" || rawStatus === "INACTIVE" || rawStatus === "SUSPENDED"
        ? rawStatus
        : "ACTIVE";
    return {
      id: asString(obj.id),
      name: asString(obj.name, "Unnamed Organization"),
      status,
      billingStatus: asString(obj.billingStatus, "TRIAL"),
      serviceEnabled: asBoolean(obj.serviceEnabled, true),
      createdAt: asString(obj.createdAt, new Date().toISOString()),
      lastActiveAt: asNullableString(obj.lastActiveAt),
      ownerEmail: asNullableString(obj.ownerEmail),
      ownerName: asNullableString(obj.ownerName),
      walletBalancePaise: asNumber(obj.walletBalancePaise),
      memberCount: asNumber(obj.memberCount),
      aggregateUsage: {
        eventsCount: asNumber(agg.eventsCount),
        campaignsCount: asNumber(agg.campaignsCount),
        callsCount: asNumber(agg.callsCount),
      },
    };
  });

  return {
    items,
    pagination: {
      page: Math.max(1, asNumber(pagination.page, 1)),
      pageSize: Math.max(1, asNumber(pagination.pageSize, 10)),
      total: Math.max(0, asNumber(pagination.total, items.length)),
      totalPages: Math.max(1, asNumber(pagination.totalPages, 1)),
    },
  };
}

export interface OrganizationDetail {
  id: string;
  name: string;
  slug: string | null;
  status: string;
  billingStatus: string;
  serviceEnabled: boolean;
  testModeEnabled: boolean;
  testCallLimit: number;
  createdAt: string;
  lastActiveAt: string | null;
  owner: { id: string; email: string | null; name: string | null };
  walletBalancePaise: number;
  totalDurationSeconds?: number;
  aggregateUsage: {
    eventsCount: number;
    campaignsCount: number;
    callsCount: number;
    memberCount: number;
  };
  recentActivity: Array<{
    id: string;
    action: string;
    actorEmail: string | null;
    createdAt: string;
  }>;
  privacyNotice: string;
}

export function normalizeOrganizationDetail(
  data: Record<string, unknown>,
  endpoint: string
): OrganizationDetail {
  if (!asString(data.id)) {
    throw new SuperAdminApiError(
      "malformed_response",
      "Unexpected response format: missing organization id."
    );
  }
  const owner = isPlainObject(data.owner) ? data.owner : {};
  const agg = isPlainObject(data.aggregateUsage) ? data.aggregateUsage : {};
  return {
    id: asString(data.id),
    name: asString(data.name, "Organization"),
    slug: asNullableString(data.slug),
    status: asString(data.status, "ACTIVE"),
    billingStatus: asString(data.billingStatus, "TRIAL"),
    serviceEnabled: asBoolean(data.serviceEnabled, true),
    testModeEnabled: asBoolean(data.testModeEnabled, false),
    testCallLimit: asNumber(data.testCallLimit, 2),
    createdAt: asString(data.createdAt, new Date().toISOString()),
    lastActiveAt: asNullableString(data.lastActiveAt),
    owner: {
      id: asString(owner.id),
      email: asNullableString(owner.email),
      name: asNullableString(owner.name),
    },
    walletBalancePaise: asNumber(data.walletBalancePaise),
    totalDurationSeconds: asNumber(data.totalDurationSeconds),
    aggregateUsage: {
      eventsCount: asNumber(agg.eventsCount),
      campaignsCount: asNumber(agg.campaignsCount),
      callsCount: asNumber(agg.callsCount),
      memberCount: asNumber(agg.memberCount),
    },
    recentActivity: normalizeArrayField(data.recentActivity, "recentActivity", endpoint),
    privacyNotice: asString(data.privacyNotice),
  };
}

export interface BillingOverview {
  callPricePaise: number;
  users: Array<{ id: string; email: string | null; name: string | null; balancePaise: number }>;
  paymentRequests: Array<{
    id: string;
    userEmail: string | null;
    amountPaise: number;
    guestCount: number;
    status: string;
    reference: string | null;
  }>;
  transactions: Array<{
    id: string;
    type: string;
    amountPaise: number;
    balanceAfterPaise: number;
    description: string | null;
    createdAt: string;
    userEmail: string | null;
  }>;
}

export function normalizeBillingOverview(
  data: Record<string, unknown>,
  endpoint: string
): BillingOverview {
  return {
    callPricePaise: asNumber(data.callPricePaise, 600),
    users: normalizeArrayField(data.users, "users", endpoint),
    paymentRequests: normalizeArrayField(data.paymentRequests, "paymentRequests", endpoint),
    transactions: normalizeArrayField(data.transactions, "transactions", endpoint),
  };
}

export interface InvoiceRow {
  id: string;
  invoiceNumber: string;
  organizationName: string;
  isDemo: boolean;
  usagePaise: number;
  gstPaise: number;
  totalPayablePaise: number;
  amountPaidPaise: number;
  status: string;
  verifiedPaymentRef: string | null;
}

export function normalizeInvoicesList(
  data: Record<string, unknown>,
  endpoint: string
): { invoices: InvoiceRow[] } {
  return {
    invoices: normalizeArrayField(data.invoices, "invoices", endpoint),
  };
}

export interface AnalyticsData {
  totals: {
    calls: number;
    completed: number;
    failed: number;
    durationSeconds: number;
    billedPaise: number;
  };
  byOrganization: Array<{
    organizationId: string;
    organizationName: string;
    calls: number;
    completed: number;
    failed: number;
    durationSeconds: number;
    billedPaise: number;
  }>;
}

export function normalizeAnalyticsData(
  data: Record<string, unknown>,
  endpoint: string
): AnalyticsData {
  const totals = isPlainObject(data.totals) ? data.totals : {};
  return {
    totals: {
      calls: asNumber(totals.calls),
      completed: asNumber(totals.completed),
      failed: asNumber(totals.failed),
      durationSeconds: asNumber(totals.durationSeconds),
      billedPaise: asNumber(totals.billedPaise),
    },
    byOrganization: normalizeArrayField(data.byOrganization, "byOrganization", endpoint),
  };
}

export interface CostDashboard {
  unavailableMessage: string | null;
  rateCards: Array<{
    id: string;
    provider: string;
    service: string;
    unit: string;
    ratePaise: number;
    gstPercent: number;
    source: string;
    effectiveFrom: string;
    version: number;
    isVerified: boolean;
    isActive: boolean;
  }>;
  summary: {
    production: {
      calls: number;
      estimatedProviderCostPaise: number;
      reconciledProviderCostPaise: number;
      customerChargePaise: number;
      taxPaise: number;
      grossMarginPaise: number;
    };
    demo: {
      calls: number;
      estimatedProviderCostPaise: number;
      reconciledProviderCostPaise: number;
      customerChargePaise: number;
      taxPaise: number;
      grossMarginPaise: number;
    };
  };
  callCosts: Array<{
    id: string;
    callAttemptId: string;
    organizationName: string;
    isDemo: boolean;
    durationSeconds: number;
    exotelCostPaise: number | null;
    sttCostPaise: number | null;
    llmCostPaise: number | null;
    ttsCostPaise: number | null;
    taxPaise: number;
    estimatedProviderCostPaise: number | null;
    reconciledProviderCostPaise: number | null;
    customerChargePaise: number;
    grossMarginPaise: number | null;
    reconciliationStatus: string;
    rateNote: string | null;
  }>;
}

export function normalizeProviderCostDashboard(
  data: Record<string, unknown>,
  endpoint: string
): CostDashboard {
  const summary = isPlainObject(data.summary) ? data.summary : {};
  const prod = isPlainObject(summary.production) ? summary.production : {};
  const demo = isPlainObject(summary.demo) ? summary.demo : {};
  return {
    unavailableMessage: asNullableString(data.unavailableMessage),
    rateCards: normalizeArrayField(data.rateCards, "rateCards", endpoint),
    summary: {
      production: {
        calls: asNumber(prod.calls),
        estimatedProviderCostPaise: asNumber(prod.estimatedProviderCostPaise),
        reconciledProviderCostPaise: asNumber(prod.reconciledProviderCostPaise),
        customerChargePaise: asNumber(prod.customerChargePaise),
        taxPaise: asNumber(prod.taxPaise),
        grossMarginPaise: asNumber(prod.grossMarginPaise),
      },
      demo: {
        calls: asNumber(demo.calls),
        estimatedProviderCostPaise: asNumber(demo.estimatedProviderCostPaise),
        reconciledProviderCostPaise: asNumber(demo.reconciledProviderCostPaise),
        customerChargePaise: asNumber(demo.customerChargePaise),
        taxPaise: asNumber(demo.taxPaise),
        grossMarginPaise: asNumber(demo.grossMarginPaise),
      },
    },
    callCosts: normalizeArrayField(data.callCosts, "callCosts", endpoint),
  };
}

export interface MonitoringData {
  checkedAt: string;
  services: Array<{
    name: string;
    status: "healthy" | "degraded" | "unavailable" | "unknown";
    detail: string;
  }>;
  recentErrors: Array<{
    id: string;
    requestId: string;
    endpoint: string;
    method: string;
    statusCode: number;
    severity: "client_error" | "server_error";
    errorCategory: string;
    safeMessage: string;
    module: string;
    timestamp: string;
    resolved: boolean;
  }>;
  recentWebhookFailures: Array<{
    id: string;
    provider: string;
    eventType: string;
    status: string;
    signatureValid: boolean;
    errorMessage: string;
    receivedAt: string;
  }>;
  aggregateCallStatuses: Array<{ status: string; count: number }>;
}

export function normalizeMonitoringData(
  data: Record<string, unknown>,
  endpoint: string
): MonitoringData {
  return {
    checkedAt: asString(data.checkedAt, new Date().toISOString()),
    services: normalizeArrayField(data.services, "services", endpoint),
    recentErrors: normalizeArrayField(data.recentErrors, "recentErrors", endpoint),
    recentWebhookFailures: normalizeArrayField(
      data.recentWebhookFailures,
      "recentWebhookFailures",
      endpoint
    ),
    aggregateCallStatuses: normalizeArrayField(
      data.aggregateCallStatuses,
      "aggregateCallStatuses",
      endpoint
    ),
  };
}

export interface ServiceControlData {
  providers: {
    sttProvider: string;
    sttModel: string;
    llmProvider: string;
    llmModel: string;
    ttsProvider: string;
    ttsModel: string;
    voiceProvider: string;
    exotelTelephonyEnabled: boolean;
  };
  limits: {
    maxCallSeconds: number;
    maxConcurrentCalls: number;
    maxTurnsPerCall: number;
  };
  campaigns: Array<{
    id: string;
    name: string;
    status: string;
    eventTitle: string;
    organizationName: string;
    jobsCount: number;
    totalRecipients: number;
    completedCalls: number;
    failedCalls: number;
    remainingRecipients: number;
    createdAt: string;
    lastActivityAt: string;
  }>;
  organizations: Array<{
    id: string;
    name: string;
    status: string;
    serviceEnabled: boolean;
  }>;
}

export function normalizeServiceControlData(
  data: Record<string, unknown>,
  endpoint: string
): ServiceControlData {
  const providers = isPlainObject(data.providers) ? data.providers : {};
  const limits = isPlainObject(data.limits) ? data.limits : {};
  return {
    providers: {
      sttProvider: asString(providers.sttProvider, "sarvam"),
      sttModel: asString(providers.sttModel, "saaras:v4"),
      llmProvider: asString(providers.llmProvider, "sarvam"),
      llmModel: asString(providers.llmModel, "sarvam-105b"),
      ttsProvider: asString(providers.ttsProvider, "sarvam"),
      ttsModel: asString(providers.ttsModel, "bulbul:v4-flash"),
      voiceProvider: asString(providers.voiceProvider, "exotel"),
      exotelTelephonyEnabled: asBoolean(providers.exotelTelephonyEnabled, false),
    },
    limits: {
      maxCallSeconds: asNumber(limits.maxCallSeconds, 60),
      maxConcurrentCalls: asNumber(limits.maxConcurrentCalls, 1),
      maxTurnsPerCall: asNumber(limits.maxTurnsPerCall, 8),
    },
    campaigns: normalizeArrayField(data.campaigns, "campaigns", endpoint),
    organizations: normalizeArrayField(data.organizations, "organizations", endpoint),
  };
}

export interface AuditLogItem {
  id: string;
  adminUserId: string | null;
  adminEmail: string | null;
  action: string;
  entityType: string;
  entityId: string;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
}

export interface AuditLogsListResponse {
  items: AuditLogItem[];
  pagination: {
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  };
}

export function normalizeAuditLogsList(
  data: Record<string, unknown>,
  endpoint: string
): AuditLogsListResponse {
  const pagination = isPlainObject(data.pagination) ? data.pagination : {};
  const items = normalizeArrayField<AuditLogItem>(data.items, "items", endpoint);
  return {
    items,
    pagination: {
      page: Math.max(1, asNumber(pagination.page, 1)),
      pageSize: Math.max(1, asNumber(pagination.pageSize, 20)),
      total: Math.max(0, asNumber(pagination.total, items.length)),
      totalPages: Math.max(1, asNumber(pagination.totalPages, 1)),
    },
  };
}

export interface SettingsData {
  frozenVoiceEngine: {
    sttProvider: string;
    sttModel: string;
    llmProvider: string;
    llmModel: string;
    ttsProvider: string;
    ttsModel: string;
    voiceProvider: string;
  };
  voiceRegistry: Array<{
    voiceId: string;
    displayName: string;
    gender: "male" | "female";
    provider: string;
    model: string;
    languageSupport: string[];
    active: boolean;
    isDefault: boolean;
  }>;
  savedConfig: {
    defaultTestRecipientLimit: number;
    allowTestCalls: boolean;
    maintenanceNotice: string;
  };
}

export function normalizeSettingsData(
  data: Record<string, unknown>,
  endpoint: string
): SettingsData {
  const engine = isPlainObject(data.frozenVoiceEngine) ? data.frozenVoiceEngine : {};
  const saved = isPlainObject(data.savedConfig) ? data.savedConfig : {};
  const voiceRegistry = normalizeArrayField(
    data.voiceRegistry,
    "voiceRegistry",
    endpoint,
    (raw) => {
      const v = isPlainObject(raw) ? raw : {};
      return {
        voiceId: asString(v.voiceId),
        displayName: asString(v.displayName),
        gender: v.gender === "female" ? ("female" as const) : ("male" as const),
        provider: asString(v.provider, "sarvam"),
        model: asString(v.model, "bulbul:v4-flash"),
        languageSupport: normalizeArrayField<string>(
          v.languageSupport,
          "voiceRegistry.languageSupport",
          endpoint
        ),
        active: asBoolean(v.active, true),
        isDefault: asBoolean(v.isDefault, false),
      };
    }
  );

  return {
    frozenVoiceEngine: {
      sttProvider: asString(engine.sttProvider, "sarvam"),
      sttModel: asString(engine.sttModel, "saaras:v4"),
      llmProvider: asString(engine.llmProvider, "sarvam"),
      llmModel: asString(engine.llmModel, "sarvam-105b"),
      ttsProvider: asString(engine.ttsProvider, "sarvam"),
      ttsModel: asString(engine.ttsModel, "bulbul:v4-flash"),
      voiceProvider: asString(engine.voiceProvider, "exotel"),
    },
    voiceRegistry,
    savedConfig: {
      defaultTestRecipientLimit: asNumber(saved.defaultTestRecipientLimit, 2),
      allowTestCalls: asBoolean(saved.allowTestCalls, true),
      maintenanceNotice: asString(saved.maintenanceNotice, ""),
    },
  };
}

export interface NotificationRow {
  id: string;
  category: string;
  severity: string;
  title: string;
  message: string;
  isRead: boolean;
  createdAt: string;
}

export function normalizeNotificationsList(
  data: Record<string, unknown>,
  endpoint: string
): { unreadCount: number; items: NotificationRow[] } {
  return {
    unreadCount: asNumber(data.unreadCount),
    items: normalizeArrayField(data.items, "items", endpoint),
  };
}

export interface UsageMonitoringData {
  summary: {
    totalObserved: number;
    productionCalls: number;
    demoCalls: number;
    totalDurationSeconds: number;
  };
  rows: Array<{
    callAttemptId: string;
    organizationName: string;
    eventTitle: string;
    campaignName: string;
    provider: string;
    status: string;
    durationSeconds: number;
    sttSeconds: number;
    llmTokens: number;
    ttsChars: number;
    reconciliationStatus: string;
    isDemo: boolean;
    createdAt: string;
  }>;
}

export function normalizeUsageMonitoringData(
  data: Record<string, unknown>,
  endpoint: string
): UsageMonitoringData {
  const summary = isPlainObject(data.summary) ? data.summary : {};
  return {
    summary: {
      totalObserved: asNumber(summary.totalObserved),
      productionCalls: asNumber(summary.productionCalls),
      demoCalls: asNumber(summary.demoCalls),
      totalDurationSeconds: asNumber(summary.totalDurationSeconds),
    },
    rows: normalizeArrayField(data.rows, "rows", endpoint),
  };
}

export interface TestEnvData {
  walletExemptForSuperAdmin?: boolean;
  limits: {
    defaultRecipients: number;
    maxRecipients: number;
    maxConcurrency: number;
    autoRetry: boolean;
  };
  categories: Array<{ id: string; displayName: string }>;
  voices: Array<{
    voiceId: string;
    displayName: string;
    gender: "male" | "female";
    model: string;
    isDefault: boolean;
  }>;
  demoEvents: Array<{
    id: string;
    title: string;
    eventType: string | null;
    description: string | null;
    organizerName: string | null;
    startsAt: string;
    venue: string | null;
    venueAddress: string | null;
    eventTheme: string | null;
    dressCode: string | null;
    additionalEventDetails: string | null;
    agentGender: string | null;
    languageCode: string | null;
    defaultVoiceProfile: {
      id: string;
      speakerId: string;
      name: string;
      gender: string | null;
      languageCode: string;
    } | null;
    guests: Array<{
      id: string;
      name: string | null;
      phoneE164: string;
      preferredLanguage: string | null;
      isEligible: boolean;
      rsvp: { status: string; headcount: number | null; notes: string | null } | null;
    }>;
    _count: { guests: number; campaigns: number; rsvps: number };
  }>;
  recentTestAttempts: Array<{
    id: string;
    providerCallSid: string | null;
    status: string;
    durationSeconds: number | null;
    endReason: string | null;
    createdAt: string;
    callJob: {
      event: { id: string; title: string } | null;
      guest: { id: string; name: string | null } | null;
    } | null;
    transcript: {
      rawText: string;
      detectedLanguage: string | null;
      extractedRsvpStatus: string | null;
    } | null;
  }>;
}

export function normalizeTestEnvData(
  data: Record<string, unknown>,
  endpoint: string
): TestEnvData {
  const limits = isPlainObject(data.limits) ? data.limits : {};
  const demoEvents = normalizeArrayField<TestEnvData["demoEvents"][number]>(
    data.demoEvents,
    "demoEvents",
    endpoint,
    (raw) => {
      const ev = isPlainObject(raw) ? raw : {};
      const count = isPlainObject(ev._count) ? ev._count : {};
      return {
        ...(ev as unknown as TestEnvData["demoEvents"][number]),
        guests: normalizeArrayField(
          ev.guests,
          "demoEvents.guests",
          endpoint
        ) as TestEnvData["demoEvents"][number]["guests"],
        _count: {
          guests: asNumber(count.guests),
          campaigns: asNumber(count.campaigns),
          rsvps: asNumber(count.rsvps),
        },
      };
    }
  );

  return {
    walletExemptForSuperAdmin: asBoolean(data.walletExemptForSuperAdmin, true),
    limits: {
      defaultRecipients: asNumber(limits.defaultRecipients, 2),
      maxRecipients: asNumber(limits.maxRecipients, 5),
      maxConcurrency: asNumber(limits.maxConcurrency, 1),
      autoRetry: asBoolean(limits.autoRetry, false),
    },
    categories: normalizeArrayField(data.categories, "categories", endpoint),
    voices: normalizeArrayField(data.voices, "voices", endpoint),
    demoEvents,
    recentTestAttempts: normalizeArrayField(
      data.recentTestAttempts,
      "recentTestAttempts",
      endpoint
    ),
  };
}
