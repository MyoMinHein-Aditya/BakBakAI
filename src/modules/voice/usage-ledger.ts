export type UsageProvider = "sarvam-stt" | "sarvam-tts" | "groq-llm" | "sarvam-llm";
export type UsageOutcome =
  | "ATTEMPTED"
  | "OK"
  | "BLOCKED_BUDGET"
  | "BLOCKED_LIMIT"
  | "BLOCKED_DUPLICATE"
  | "ERROR"
  | "TIMEOUT";
export type BillingBasis = "APP_ESTIMATE" | "NOT_CHARGED";

export interface SarvamLimitConfig {
  maxSttSecondsPerCall: number;
  maxTtsCharsPerResponse: number;
  maxTtsCharsPerCall: number;
  maxTurnsPerCall: number;
  maxConcurrentRequests: number;
  estimatedBudgetPaise: number;
  estSttPaisePerMin: number;
  estTtsPaisePer1kChars: number;
}

export const DEFAULT_SARVAM_LIMITS: SarvamLimitConfig = {
  maxSttSecondsPerCall: 30,
  maxTtsCharsPerResponse: 250,
  maxTtsCharsPerCall: 1000,
  maxTurnsPerCall: 8,
  maxConcurrentRequests: 1,
  estimatedBudgetPaise: 8000,
  estSttPaisePerMin: 49,
  estTtsPaisePer1kChars: 200,
};

export interface UsageLedgerEntry {
  timestamp: string;
  sessionId: string;
  callSid: string | null;
  provider: UsageProvider;
  sttSeconds: number;
  ttsChars: number;
  llmPromptTokens: number;
  llmCompletionTokens: number;
  outcome: UsageOutcome;
  billingBasis: BillingBasis;
  /** Conservative local estimate only — NOT official provider billing. */
  estimatedCostPaise: number;
}

export interface CallUsageSnapshot {
  sessionId: string;
  callSid: string | null;
  sttSeconds: number;
  ttsChars: number;
  ttsRequestedChars: number;
  ttsFailedChars: number;
  llmPromptTokens: number;
  llmCompletionTokens: number;
  estimatedCostPaise: number;
  attemptedOperations: number;
  succeededOperations: number;
  failedOperations: number;
  entries: UsageLedgerEntry[];
}

/**
 * Process-wide conservative budget guard + per-call usage ledger.
 * Fails closed when the configured estimated budget is exhausted.
 */
export class SarvamUsageGuard {
  private estimatedSpentPaise = 0;
  private activeProviderRequests = 0;
  private readonly entries: UsageLedgerEntry[] = [];

  constructor(private readonly limits: SarvamLimitConfig = DEFAULT_SARVAM_LIMITS) {}

  getLimits(): SarvamLimitConfig {
    return this.limits;
  }

  getEstimatedSpentPaise(): number {
    return this.estimatedSpentPaise;
  }

  getRemainingEstimatedBudgetPaise(): number {
    return Math.max(0, this.limits.estimatedBudgetPaise - this.estimatedSpentPaise);
  }

  isBudgetAvailable(): boolean {
    if (!Number.isFinite(this.limits.estimatedBudgetPaise) || this.limits.estimatedBudgetPaise <= 0) {
      return false;
    }
    return this.estimatedSpentPaise < this.limits.estimatedBudgetPaise;
  }

  tryAcquireConcurrencySlot(): boolean {
    if (this.activeProviderRequests >= this.limits.maxConcurrentRequests) {
      return false;
    }
    this.activeProviderRequests += 1;
    return true;
  }

  acquireConcurrencyPermit(): (() => void) | null {
    if (!this.tryAcquireConcurrencySlot()) {
      return null;
    }
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this.releaseConcurrencySlot();
    };
  }

  getActiveConcurrencyCount(): number {
    return this.activeProviderRequests;
  }

  releaseConcurrencySlot(): void {
    this.activeProviderRequests = Math.max(0, this.activeProviderRequests - 1);
  }

  recordEntry(entry: Omit<UsageLedgerEntry, "timestamp">): void {
    this.estimatedSpentPaise += entry.estimatedCostPaise;
    this.entries.push({ ...entry, timestamp: new Date().toISOString() });
    if (this.entries.length > 2000) {
      this.entries.splice(0, 500);
    }
  }

  getRecentEntries(limit = 50): UsageLedgerEntry[] {
    return this.entries.slice(-limit);
  }

  createCallSessionTracker(sessionId: string): CallUsageTracker {
    return new CallUsageTracker(this, sessionId);
  }
}

export class CallUsageTracker {
  private callSid: string | null = null;
  private sttBytes = 0;
  private sttSeconds = 0;
  private ttsChars = 0;
  private ttsRequestedChars = 0;
  private ttsFailedChars = 0;
  private reservedTtsChars = 0;
  private llmPromptTokens = 0;
  private llmCompletionTokens = 0;
  private estimatedCostPaise = 0;
  private callEnded = false;
  private lastTtsTurnId: string | number | null = null;
  private lastTtsNormalized: string | null = null;
  private readonly committedTtsRequestIds = new Set<string>();
  private readonly entries: UsageLedgerEntry[] = [];

  constructor(
    private readonly guard: SarvamUsageGuard,
    private readonly sessionId: string
  ) {}

  setCallSid(callSid: string): void {
    this.callSid = callSid;
  }

  markEnded(): void {
    this.callEnded = true;
  }

  get isEnded(): boolean {
    return this.callEnded;
  }

  canProcessTurn(turnNumber: number): { allowed: boolean; reason?: string } {
    const limits = this.guard.getLimits();
    if (!this.guard.isBudgetAvailable()) {
      return { allowed: false, reason: "SARVAM_BUDGET_EXHAUSTED" };
    }
    if (turnNumber > limits.maxTurnsPerCall) {
      return { allowed: false, reason: "MAX_TURNS_REACHED" };
    }
    return { allowed: true };
  }

  checkAndRecordSttAudio(pcmBytes: number, sampleRate: 8000 | 16000): { allowed: boolean; reason?: string } {
    const limits = this.guard.getLimits();
    if (!this.guard.isBudgetAvailable()) {
      this.push("sarvam-stt", { sttSeconds: 0, outcome: "BLOCKED_BUDGET", estimatedCostPaise: 0 });
      return { allowed: false, reason: "SARVAM_BUDGET_EXHAUSTED" };
    }
    const deltaSeconds = pcmBytes / (sampleRate * 2);
    if (this.sttSeconds + deltaSeconds > limits.maxSttSecondsPerCall) {
      this.push("sarvam-stt", { sttSeconds: 0, outcome: "BLOCKED_LIMIT", estimatedCostPaise: 0 });
      return { allowed: false, reason: "MAX_STT_DURATION_REACHED" };
    }
    this.sttBytes += pcmBytes;
    this.sttSeconds += deltaSeconds;
    const estCost = (deltaSeconds / 60) * limits.estSttPaisePerMin;
    this.estimatedCostPaise += estCost;
    this.guard.recordEntry({
      sessionId: this.sessionId,
      callSid: this.callSid,
      provider: "sarvam-stt",
      sttSeconds: deltaSeconds,
      ttsChars: 0,
      llmPromptTokens: 0,
      llmCompletionTokens: 0,
      outcome: "OK",
      billingBasis: "APP_ESTIMATE",
      estimatedCostPaise: estCost,
    });
    return { allowed: true };
  }

  /**
   * Validates TTS eligibility and records an ATTEMPTED ledger entry with zero cost.
   * Duplicate detection is scoped to the same turn (`turnId`), so different turns can
   * legitimately speak similar text while intra-turn retries/duplicates are prevented.
   * Actual chars and estimated cost are only committed via `commitTtsSuccess` once playback completes.
   */
  checkAndReserveTts(
    text: string,
    options?: { turnId?: string | number; requestId?: string }
  ): { allowed: boolean; trimmedText?: string; reason?: string } {
    if (this.callEnded) {
      return { allowed: false, reason: "CALL_ENDED" };
    }
    const limits = this.guard.getLimits();
    const clean = text.trim();
    if (!clean) {
      return { allowed: false, reason: "EMPTY_TTS_TEXT" };
    }
    if (!this.guard.isBudgetAvailable()) {
      this.push("sarvam-tts", {
        ttsChars: 0,
        outcome: "BLOCKED_BUDGET",
        billingBasis: "NOT_CHARGED",
        estimatedCostPaise: 0,
      });
      return { allowed: false, reason: "SARVAM_BUDGET_EXHAUSTED" };
    }
    const normalized = clean.toLowerCase();
    const turnKey = options?.turnId ?? "default";
    if (this.lastTtsTurnId === turnKey && this.lastTtsNormalized === normalized) {
      this.push("sarvam-tts", {
        ttsChars: 0,
        outcome: "BLOCKED_DUPLICATE",
        billingBasis: "NOT_CHARGED",
        estimatedCostPaise: 0,
      });
      return { allowed: false, reason: "DUPLICATE_TTS_PREVENTED" };
    }
    const capped =
      clean.length > limits.maxTtsCharsPerResponse
        ? clean.slice(0, limits.maxTtsCharsPerResponse).trimEnd()
        : clean;
    if (this.ttsChars + this.reservedTtsChars + capped.length > limits.maxTtsCharsPerCall) {
      this.push("sarvam-tts", {
        ttsChars: 0,
        outcome: "BLOCKED_LIMIT",
        billingBasis: "NOT_CHARGED",
        estimatedCostPaise: 0,
      });
      return { allowed: false, reason: "MAX_TTS_CHARS_REACHED" };
    }
    this.lastTtsTurnId = turnKey;
    this.lastTtsNormalized = normalized;
    this.ttsRequestedChars += capped.length;
    this.reservedTtsChars += capped.length;
    this.push("sarvam-tts", {
      ttsChars: capped.length,
      outcome: "ATTEMPTED",
      billingBasis: "NOT_CHARGED",
      estimatedCostPaise: 0,
    });
    return { allowed: true, trimmedText: capped };
  }

  /** Commits TTS character usage and app-estimated cost ONLY after audio playback completed. */
  commitTtsSuccess(chars: number, options?: { requestId?: string }): void {
    if (this.callEnded) return;
    if (options?.requestId) {
      if (this.committedTtsRequestIds.has(options.requestId)) return;
      this.committedTtsRequestIds.add(options.requestId);
    }
    const safeChars = Math.max(0, Math.trunc(chars));
    const limits = this.guard.getLimits();
    this.reservedTtsChars = Math.max(0, this.reservedTtsChars - safeChars);
    this.ttsChars += safeChars;
    const estCost = (safeChars / 1000) * limits.estTtsPaisePer1kChars;
    this.estimatedCostPaise += estCost;
    this.push("sarvam-tts", {
      ttsChars: safeChars,
      outcome: "OK",
      billingBasis: "APP_ESTIMATE",
      estimatedCostPaise: estCost,
    });
  }

  /** Releases reserved TTS chars when a turn is cancelled before playback completes (not billed). */
  releaseReservedTts(chars: number): void {
    this.reservedTtsChars = Math.max(0, this.reservedTtsChars - Math.max(0, Math.trunc(chars)));
  }

  /** Records a failed TTS attempt with attempted chars, NOT_CHARGED billingBasis, and zero cost. */
  recordTtsFailure(outcome: "ERROR" | "TIMEOUT", chars = 0): void {
    if (this.callEnded) return;
    const safeChars = Math.max(0, Math.trunc(chars));
    this.lastTtsNormalized = null;
    this.lastTtsTurnId = null;
    this.ttsFailedChars += safeChars;
    this.reservedTtsChars = Math.max(0, this.reservedTtsChars - safeChars);
    this.push("sarvam-tts", {
      ttsChars: safeChars,
      outcome,
      billingBasis: "NOT_CHARGED",
      estimatedCostPaise: 0,
    });
  }

  recordLlmUsage(
    provider: "groq-llm" | "sarvam-llm",
    promptTokens: number,
    completionTokens: number,
    outcome: UsageOutcome = "OK"
  ): void {
    if (this.callEnded) return;
    this.llmPromptTokens += promptTokens;
    this.llmCompletionTokens += completionTokens;
    this.push(provider, {
      llmPromptTokens: promptTokens,
      llmCompletionTokens: completionTokens,
      outcome,
      estimatedCostPaise: 0,
    });
  }

  recordFailure(provider: UsageProvider, outcome: "ERROR" | "TIMEOUT"): void {
    if (this.callEnded) return;
    this.push(provider, { outcome, estimatedCostPaise: 0 });
  }

  snapshot(): CallUsageSnapshot {
    const attemptedOperations = this.entries.filter((e) => e.outcome === "ATTEMPTED").length;
    const succeededOperations = this.entries.filter((e) => e.outcome === "OK").length;
    const failedOperations = this.entries.filter(
      (e) => e.outcome === "ERROR" || e.outcome === "TIMEOUT"
    ).length;
    return {
      sessionId: this.sessionId,
      callSid: this.callSid,
      sttSeconds: Math.round(this.sttSeconds * 100) / 100,
      ttsChars: this.ttsChars,
      ttsRequestedChars: this.ttsRequestedChars,
      ttsFailedChars: this.ttsFailedChars,
      llmPromptTokens: this.llmPromptTokens,
      llmCompletionTokens: this.llmCompletionTokens,
      estimatedCostPaise: Math.round(this.estimatedCostPaise * 100) / 100,
      attemptedOperations,
      succeededOperations,
      failedOperations,
      entries: [...this.entries],
    };
  }

  private push(
    provider: UsageProvider,
    partial: Partial<Omit<UsageLedgerEntry, "timestamp" | "sessionId" | "callSid" | "provider">> & {
      outcome: UsageOutcome;
      billingBasis?: BillingBasis;
      estimatedCostPaise: number;
    }
  ): void {
    const entry: Omit<UsageLedgerEntry, "timestamp"> = {
      sessionId: this.sessionId,
      callSid: this.callSid,
      provider,
      sttSeconds: partial.sttSeconds ?? 0,
      ttsChars: partial.ttsChars ?? 0,
      llmPromptTokens: partial.llmPromptTokens ?? 0,
      llmCompletionTokens: partial.llmCompletionTokens ?? 0,
      outcome: partial.outcome,
      billingBasis: partial.billingBasis ?? (partial.estimatedCostPaise > 0 ? "APP_ESTIMATE" : "NOT_CHARGED"),
      estimatedCostPaise: partial.estimatedCostPaise,
    };
    this.entries.push({ ...entry, timestamp: new Date().toISOString() });
    this.guard.recordEntry(entry);
  }
}
