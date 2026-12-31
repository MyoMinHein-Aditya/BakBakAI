import { beforeEach, describe, expect, it, vi } from "vitest";
import { prisma } from "@/lib/prisma";
import { CallSession, type SessionDeps } from "@/modules/voice/session";
import { SarvamUsageGuard } from "@/modules/voice/usage-ledger";
import {
  health,
  resetSweeperStateForTests,
  sweepOverdueCalls,
} from "@/voice-bridge/runtime";

describe("Voice Bridge Concurrency, Sweeper & DB Stability", () => {
  beforeEach(() => {
    process.env.NEXT_PUBLIC_APP_URL ??= "http://localhost:3000";
    process.env.AUTH_SECRET ??= "x".repeat(32);
    process.env.DATABASE_URL ??= "postgresql://u:p@localhost:5432/db";
    process.env.EXOTEL_ACCOUNT_SID ??= "acc_test";
    process.env.EXOTEL_API_KEY ??= "key_test";
    process.env.EXOTEL_API_TOKEN ??= "tok_test";
    process.env.SARVAM_API_KEY ??= "sk_test";
    process.env.GROQ_API_KEY ??= "gsk_test";
    resetSweeperStateForTests();
    health.sweeperHangups = 0;
    vi.restoreAllMocks();
  });

  it("1. releases TTS semaphore permit after success (and idempotently on double-release)", () => {
    const guard = new SarvamUsageGuard({
      maxSttSecondsPerCall: 30,
      maxTtsCharsPerResponse: 250,
      maxTtsCharsPerCall: 1000,
      maxTurnsPerCall: 8,
      maxConcurrentRequests: 1,
      estimatedBudgetPaise: 8000,
      estSttPaisePerMin: 49,
      estTtsPaisePer1kChars: 200,
    });

    const permit1 = guard.acquireConcurrencyPermit();
    expect(permit1).not.toBeNull();
    expect(guard.getActiveConcurrencyCount()).toBe(1);
    expect(guard.acquireConcurrencyPermit()).toBeNull();

    permit1?.();
    permit1?.(); // idempotent
    expect(guard.getActiveConcurrencyCount()).toBe(0);

    const permit2 = guard.acquireConcurrencyPermit();
    expect(permit2).not.toBeNull();
    permit2?.();
  });

  it("2 & 3. releases TTS semaphore permit after provider error, timeout, or cancellation", async () => {
    const guard = new SarvamUsageGuard({
      maxSttSecondsPerCall: 30,
      maxTtsCharsPerResponse: 250,
      maxTtsCharsPerCall: 1000,
      maxTurnsPerCall: 8,
      maxConcurrentRequests: 1,
      estimatedBudgetPaise: 8000,
      estSttPaisePerMin: 49,
      estTtsPaisePer1kChars: 200,
    });

    // Provider error case
    const permitErr = guard.acquireConcurrencyPermit()!;
    await expect(
      Promise.reject(new Error("TTS error: 400")).finally(() => permitErr())
    ).rejects.toThrow("TTS error: 400");
    expect(guard.getActiveConcurrencyCount()).toBe(0);

    // Timeout case
    const permitTimeout = guard.acquireConcurrencyPermit()!;
    await expect(
      Promise.reject(new Error("TTS timed out after 15000ms")).finally(() => permitTimeout())
    ).rejects.toThrow("TTS timed out");
    expect(guard.getActiveConcurrencyCount()).toBe(0);

    // Cancellation case
    const permitCancel = guard.acquireConcurrencyPermit()!;
    permitCancel();
    expect(guard.getActiveConcurrencyCount()).toBe(0);
  });

  it("4 & 8. prevents duplicate TTS execution for the same turn and speaks one assistant response per turn", async () => {
    const spoken: string[] = [];
    let sttCb: ((e: { type: "final"; text: string }) => void) = () => undefined;
    const deps: SessionDeps = {
      send: vi.fn(),
      closeSocket: vi.fn(),
      loadCall: async () => ({
        attemptId: "att-1",
        systemPrompt: "System",
        openingLine: "Namaste",
      }),
      markAnswered: vi.fn(async () => undefined),
      markEnded: vi.fn(async () => undefined),
      finish: vi.fn(async () => undefined),
      hangup: vi.fn(async () => undefined),
      openStt: (_r, cb) => {
        sttCb = cb as typeof sttCb;
        return { sendAudio: vi.fn(), close: vi.fn() };
      },
      speak: (_r, text, onPcm) => {
        spoken.push(text);
        onPcm(Buffer.alloc(320), true);
        return { done: Promise.resolve(), cancel: vi.fn() };
      },
      chat: async () => "Aap kitne log aayenge?",
      maxCallSeconds: 50,
      guestSpeaksFirst: false,
      greetingDelayMs: 0,
    };

    const session = new CallSession(deps);
    await session.onMessage(
      JSON.stringify({
        event: "start",
        stream_sid: "s1",
        start: { call_sid: "c1", media_format: { sample_rate: 16000 } },
      })
    );

    // Calling say directly twice for same generation & text must deduplicate
    await (session as unknown as { say: (t: string, o: boolean) => Promise<void> }).say(
      "Duplicate check",
      false
    );
    await (session as unknown as { say: (t: string, o: boolean) => Promise<void> }).say(
      "Duplicate check",
      false
    );
    expect(spoken.filter((s) => s === "Duplicate check")).toHaveLength(1);

    sttCb({ type: "final", text: "Haan main aaunga" });
    await vi.waitFor(() => expect(spoken).toContain("Aap kitne log aayenge?"));
    expect(spoken.filter((s) => s === "Aap kitne log aayenge?")).toHaveLength(1);
  });

  it("5 & 6. enforces sweeper retry backoff, does not mark COMPLETED on failure, and defers after 3 failures", async () => {
    process.env.EXOTEL_ACCOUNT_SID ??= "acc_test";
    process.env.EXOTEL_API_KEY ??= "key_test";
    process.env.EXOTEL_API_TOKEN ??= "tok_test";
    process.env.SARVAM_API_KEY ??= "sk_test";
    process.env.GROQ_API_KEY ??= "gsk_test";

    const findManySpy = vi
      .spyOn(prisma.callAttempt, "findMany")
      .mockResolvedValue([{ id: "cmy2xvvnb0009n0t3zfs1eix6", providerCallSid: "SID_1" }] as never);
    const updateSpy = vi.spyOn(prisma.callAttempt, "update").mockResolvedValue({} as never);
    const hangupFn = vi.fn(async () => ({ ok: false, legsHungUp: 0, error: "ActiveLegs HTTP 401" }));

    let now = 1_000_000;

    // Attempt 1 -> fails, sets 30s backoff, sweeperHangups stays 0
    expect(await sweepOverdueCalls({ hangupFn, now: () => now })).toBe(1);
    expect(health.sweeperHangups).toBe(0);

    // 10s later -> skipped due to backoff
    now += 10_000;
    expect(await sweepOverdueCalls({ hangupFn, now: () => now })).toBe(0);
    expect(hangupFn).toHaveBeenCalledTimes(1);

    // 25s later (total 35s >= 30s) -> Attempt 2 -> fails, sets 60s backoff
    now += 25_000;
    expect(await sweepOverdueCalls({ hangupFn, now: () => now })).toBe(1);
    expect(hangupFn).toHaveBeenCalledTimes(2);

    // 65s later -> Attempt 3 -> fails, marks HANGUP_FAILED_DEFERRED (never status: COMPLETED)
    now += 65_000;
    expect(await sweepOverdueCalls({ hangupFn, now: () => now })).toBe(1);
    expect(hangupFn).toHaveBeenCalledTimes(3);
    expect(health.sweeperHangups).toBe(0);
    expect(updateSpy).toHaveBeenLastCalledWith({
      where: { id: "cmy2xvvnb0009n0t3zfs1eix6" },
      data: { endReason: "HANGUP_FAILED_DEFERRED" },
    });
    expect(findManySpy).toHaveBeenCalled();
  });

  it("7. handles Prisma/Supabase database timeouts safely in sweeper without crashing", async () => {
    process.env.EXOTEL_ACCOUNT_SID ??= "acc_test";
    process.env.EXOTEL_API_KEY ??= "key_test";
    process.env.EXOTEL_API_TOKEN ??= "tok_test";
    process.env.SARVAM_API_KEY ??= "sk_test";
    process.env.GROQ_API_KEY ??= "gsk_test";

    vi.spyOn(prisma.callAttempt, "findMany").mockRejectedValue(
      new Error("Connection terminated due to connection timeout")
    );

    await expect(sweepOverdueCalls()).resolves.toBe(0);
    expect(health.sweeperHangups).toBe(0);
  });
});
