export interface TurnLatencySample {
  turnId: number;
  speechEndDetectedAt: number | null;
  exotelAudioReceivedAt: number | null;
  sttRequestStartedAt: number | null;
  finalTranscriptReceivedAt: number | null;
  contextRetrievalStartedAt: number | null;
  contextRetrievalCompletedAt: number | null;
  promptAssemblyStartedAt: number | null;
  promptAssemblyCompletedAt: number | null;
  llmRequestStartedAt: number | null;
  firstLlmTokenAt: number | null;
  firstSentenceGeneratedAt: number | null;
  ttsRequestStartedAt: number | null;
  firstTtsChunkAt: number | null;
  ttsCompletedAt: number | null;
  firstAudioSentToExotelAt: number | null;
  playbackStartedAt: number | null;
  browserPlaybackAckAt: number | null;
}

export interface TurnLatencyBreakdown {
  turnId: number;
  contextRetrievalMs: number | null;
  promptAssemblyMs: number | null;
  llmTimeToFirstTokenMs: number | null;
  llmFirstSentenceMs: number | null;
  ttsTimeToFirstAudioMs: number | null;
  ttsStreamCompletionMs: number | null;
  speechEndToFirstAudioMs: number | null;
  transcriptToFirstAudioMs: number | null;
  browserFirstPlaybackMs: number | null;
}

export interface LatencyPercentileSummary {
  count: number;
  p50: number | null;
  p95: number | null;
  p99: number | null;
}

export function computeLatencyPercentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return sorted[idx] ?? null;
}

export function summarizePercentiles(values: number[]): LatencyPercentileSummary {
  return {
    count: values.length,
    p50: computeLatencyPercentile(values, 50),
    p95: computeLatencyPercentile(values, 95),
    p99: computeLatencyPercentile(values, 99),
  };
}

function delta(start: number | null, end: number | null): number | null {
  if (start === null || end === null || end < start) return null;
  return Math.round((end - start) * 100) / 100;
}

export class CallLatencyTracker {
  private readonly turns: TurnLatencySample[] = [];
  private contextSource: "redis_cache" | "memory_cache" | "postgres_fallback" | null = null;
  private contextRetrievalMs: number | null = null;
  private ttsFailures = 0;
  private streamStalls = 0;
  private incompletePlaybackCount = 0;
  private ttsCacheHits = 0;
  private ttsCacheMisses = 0;
  private browserFirstPlaybackMs: number | null = null;

  recordContextRetrieval(
    source: "redis_cache" | "memory_cache" | "postgres_fallback",
    startedAt: number,
    completedAt: number
  ): void {
    this.contextSource = source;
    this.contextRetrievalMs = delta(startedAt, completedAt);
  }

  recordTtsCacheResult(hit: boolean): void {
    if (hit) this.ttsCacheHits += 1;
    else this.ttsCacheMisses += 1;
  }

  recordTtsOutcome(outcome: { completed: boolean; stalled?: boolean; failed?: boolean }): void {
    if (outcome.failed) this.ttsFailures += 1;
    if (outcome.stalled) this.streamStalls += 1;
    if (!outcome.completed) this.incompletePlaybackCount += 1;
  }

  recordBrowserPlaybackAck(msSinceStart: number): void {
    if (this.browserFirstPlaybackMs === null && Number.isFinite(msSinceStart) && msSinceStart >= 0) {
      this.browserFirstPlaybackMs = Math.round(msSinceStart * 100) / 100;
    }
  }

  startTurn(turnId: number, initial?: Partial<TurnLatencySample>): TurnLatencySample {
    const sample: TurnLatencySample = {
      turnId,
      speechEndDetectedAt: null,
      exotelAudioReceivedAt: null,
      sttRequestStartedAt: null,
      finalTranscriptReceivedAt: null,
      contextRetrievalStartedAt: null,
      contextRetrievalCompletedAt: null,
      promptAssemblyStartedAt: null,
      promptAssemblyCompletedAt: null,
      llmRequestStartedAt: null,
      firstLlmTokenAt: null,
      firstSentenceGeneratedAt: null,
      ttsRequestStartedAt: null,
      firstTtsChunkAt: null,
      ttsCompletedAt: null,
      firstAudioSentToExotelAt: null,
      playbackStartedAt: null,
      browserPlaybackAckAt: null,
      ...initial,
    };
    this.turns.push(sample);
    return sample;
  }

  getTurnBreakdown(sample: TurnLatencySample): TurnLatencyBreakdown {
    return {
      turnId: sample.turnId,
      contextRetrievalMs:
        delta(sample.contextRetrievalStartedAt, sample.contextRetrievalCompletedAt) ??
        this.contextRetrievalMs,
      promptAssemblyMs: delta(sample.promptAssemblyStartedAt, sample.promptAssemblyCompletedAt),
      llmTimeToFirstTokenMs: delta(sample.llmRequestStartedAt, sample.firstLlmTokenAt),
      llmFirstSentenceMs: delta(sample.llmRequestStartedAt, sample.firstSentenceGeneratedAt),
      ttsTimeToFirstAudioMs: delta(sample.ttsRequestStartedAt, sample.firstTtsChunkAt),
      ttsStreamCompletionMs: delta(sample.ttsRequestStartedAt, sample.ttsCompletedAt),
      speechEndToFirstAudioMs: delta(
        sample.speechEndDetectedAt ?? sample.finalTranscriptReceivedAt,
        sample.firstAudioSentToExotelAt
      ),
      transcriptToFirstAudioMs: delta(sample.finalTranscriptReceivedAt, sample.firstAudioSentToExotelAt),
      browserFirstPlaybackMs: delta(
        sample.speechEndDetectedAt ?? sample.finalTranscriptReceivedAt,
        sample.browserPlaybackAckAt
      ),
    };
  }

  summarize() {
    const breakdowns = this.turns.map((t) => this.getTurnBreakdown(t));
    const pick = (fn: (b: TurnLatencyBreakdown) => number | null) =>
      breakdowns.map(fn).filter((v): v is number => v !== null);
    const totalTtsCache = this.ttsCacheHits + this.ttsCacheMisses;

    return {
      contextSource: this.contextSource,
      contextRetrievalMs: this.contextRetrievalMs,
      turnsMeasured: breakdowns.length,
      promptAssemblyMs: summarizePercentiles(pick((b) => b.promptAssemblyMs)),
      llmTimeToFirstTokenMs: summarizePercentiles(pick((b) => b.llmTimeToFirstTokenMs)),
      llmFirstSentenceMs: summarizePercentiles(pick((b) => b.llmFirstSentenceMs)),
      ttsTimeToFirstAudioMs: summarizePercentiles(pick((b) => b.ttsTimeToFirstAudioMs)),
      ttsStreamCompletionMs: summarizePercentiles(pick((b) => b.ttsStreamCompletionMs)),
      speechEndToFirstAudioMs: summarizePercentiles(pick((b) => b.speechEndToFirstAudioMs)),
      transcriptToFirstAudioMs: summarizePercentiles(pick((b) => b.transcriptToFirstAudioMs)),
      browserFirstPlaybackMs: this.browserFirstPlaybackMs,
      ttsCacheHitRatio:
        totalTtsCache > 0 ? Math.round((this.ttsCacheHits / totalTtsCache) * 1000) / 1000 : 0,
      ttsFailures: this.ttsFailures,
      streamStalls: this.streamStalls,
      incompletePlaybackCount: this.incompletePlaybackCount,
    };
  }
}
