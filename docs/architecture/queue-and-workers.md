# BakBak.ai — Queue & Worker Architecture

> **Status:** Phase 0 Architecture Specification (Design Only — Do NOT implement workers during Phase 0)  
> **Owner:** Distributed Systems Specialist (under Kalpataru, Engineering Lead)  
> **Note on PRD Availability:** `AGENTS.md`, `docs/requirements/BakBak-PRD-v1.md`, and `docs/requirements/7-Day-Execution-Timeline.md` are not present in the workspace at Phase 0. Any product-specific quotas, SLA targets, or retry/retention thresholds that depend on PRD v1.0 are explicitly marked `[UNVERIFIED - Awaiting PRD v1.0]`.

---

## 1. Queue Topology & BullMQ Boundaries

BakBak.ai separates **request-time API handling** (Vercel Serverless via Next.js 15 App Router) from **durable asynchronous execution** (an external, long-running Node.js/TypeScript Worker Pool using **BullMQ + Redis**).

### 1.1 Architectural Boundary Rules
1. **Vercel Serverless (`src/app/api/**`) is Producer-Only:** API routes validate requests (`zod`), enforce auth/tenant boundaries, persist canonical state to PostgreSQL (via Prisma), and enqueue lightweight job references into Redis/BullMQ. Vercel Serverless functions **must never** run BullMQ `Worker` instances or hold long-lived telephony/AI WebSocket connections.
2. **External Worker Process (`src/workers/**`) Owns Execution:** All `Worker`, `QueueEvents`, repeatable scheduler/reaper jobs, and Redis Lua concurrency/rate-limit scripts execute inside the dedicated Node.js/TS worker service.
3. **PostgreSQL is the Source of Truth; Redis is Ephemeral Coordination:** BullMQ job payloads carry minimal identifiers (`tenantId`, `campaignId`, `callJobId`, `attemptNo`, `webhookEventId`, `correlationId`). Full guest PII is hydrated from PostgreSQL at execution time and redacted in logs (`src/shared/logging/logger.ts`).

### 1.2 Queue Inventory

| Queue Name | Producer(s) | Consumer(s) | Purpose | Key Behavior |
| :--- | :--- | :--- | :--- | :--- |
| `campaign-dispatcher` | Campaign API / Scheduler | Dispatcher Worker | Expands active campaigns into eligible `CallJob`s after calling-hour & opt-out checks | Delayed scheduling to `09:00 IST` when triggered outside calling hours |
| `call-executor` | `campaign-dispatcher`, Retry scheduler | Call Executor Worker | Enforces pre-dial compliance, acquires concurrency permits, initiates outbound calls idempotently | Strict CPS token bucket + channel semaphore gating; deterministic `jobId` |
| `webhook-processor` | Webhook Ingress (`src/app/api/v1/webhooks/**`) | Webhook Worker | Applies monotonic state transitions from persisted `WebhookEvent`s, releases channel leases | High priority; serialized per `callAttemptId` / `callJobId` |
| `transcript-processor` | `webhook-processor` | Transcript Worker | Fetches call audio/transcript, runs Sarvam AI STT/NLU & RSVP classification, updates `RsvpStatus` | Bounded concurrency for AI API rate limits |
| `export-processor` | Reports API | Export Worker | Compiles campaign/RSVP exports and uploads to Object Storage (`STORAGE_PROVIDER`) | Low priority; isolated from real-time queues |
| `dead-letter` (DLQ) | All worker queues | Ops/Admin Replay Tooling | Captures exhausted/poison jobs for inspection & replay | No automatic execution |

### 1.3 BullMQ Redis Configuration
- **Key Prefix:** `bakbak:{NODE_ENV}:bull` to isolate environments.
- **Connection Settings (`ioredis`):** `maxRetriesPerRequest: null`, `enableReadyCheck: false`; separate Redis connections for `Queue` producers, `Worker` consumers, and atomic Lua scripts.

---

## 2. Worker Process Architecture
- **Runtime:** Node.js `>=22.0.0` with strict TypeScript (`src/workers/`), deployed as a containerized service outside Vercel (e.g., Railway, Fly.io, AWS ECS, or Render).
- **Health & Readiness:** Exposes `GET /health` and `GET /ready` on port `4000` (`WORKER_HEALTH_URL`), verifying event loop, PostgreSQL (`SELECT 1`), and Redis (`PING`).
- **Graceful Shutdown (`SIGTERM`/`SIGINT`):** Mark `/ready` as `503 Draining`, call `await worker.close()` on all BullMQ workers (wait up to `25s`), disconnect Prisma & Redis cleanly.
- **Telephony & AI Streaming Caveat:** Real-time bidirectional audio streaming compatibility between **Exotel** and **Sarvam AI** is **NOT assumed** and remains **unverified**. `src/modules/telephony` and `src/modules/ai-speech` are decoupled behind adapter interfaces until a technical spike confirms streaming vs. turn-based execution.

---

## 3. Job Lifecycle & State Transitions

```mermaid
stateDiagram-v2
    [*] --> QUEUED : "campaign-dispatcher creates CallJob"
    QUEUED --> CANCELLED : "Opt-out / Campaign Cancelled"
    QUEUED --> INITIATED : "call-executor dials provider"
    INITIATED --> RINGING : "Webhook: ringing"
    INITIATED --> FAILED : "Provider 4xx/5xx or Reaper timeout"
    RINGING --> ANSWERED : "Webhook: answered"
    RINGING --> BUSY : "Webhook: busy"
    RINGING --> NO_ANSWER : "Webhook: no-answer"
    RINGING --> FAILED : "Webhook: failed"
    ANSWERED --> COMPLETED : "Webhook: completed / hangup"
    ANSWERED --> FAILED : "Webhook: abnormal drop / Reaper"
    BUSY --> QUEUED : "Retry scheduled (if attempts remain)"
    NO_ANSWER --> QUEUED : "Retry scheduled (if attempts remain)"
    FAILED --> QUEUED : "Retry scheduled (if transient)"
    COMPLETED --> [*]
    CANCELLED --> [*]
```

- **Pre-Dispatch Compliance Gate (`call-executor`):** Re-checks `09:00–21:00 IST` window, `OptOut` suppression ledger, and `Campaign` active status immediately before dialing.
- **Idempotency:** `CallAttempt` is claimed in PostgreSQL with `idempotencyKey` (`bakbak:{callJobId}:{attemptNo}`) before calling the telephony API.

---

## 4. Retry, Backoff, DLQ & Crash-Recovery Strategy
- **Error Classification:** Compliance/terminal errors fail immediately (`CANCELLED`/`FAILED`); saturation/provider `429` triggers `DelayedError` (`moveToDelayed`) **without** burning an attempt; transient `5xx`/network errors retry with bounded exponential backoff + jitter; exhausted jobs route to `dead-letter` + PostgreSQL `DeadLetterJob`.
- **Lock/Lease Reaper (every 30s–60s):** Prunes expired Redis `ZSET` concurrency leases (`ZREMRANGEBYSCORE`) and reconciles `CallAttempt` rows stuck in `INITIATED`/`RINGING`/`ANSWERED` by polling the telephony provider's status API.

---

## 5. Concurrency Control & Provider Rate-Limit Handling
Three-tier Redis atomic Lua semaphore + token bucket (`all-or-nothing` acquisition):
1. **Tier 1 — Tenant Semaphore:** `bakbak:sem:tenant:{tenantId}` (`ZSET` of `callAttemptId -> expiresAtMs`).
2. **Tier 2 — Campaign Semaphore:** `bakbak:sem:campaign:{campaignId}` (`ZSET`).
3. **Tier 3 — Provider Global Limits:** Channel Semaphore `bakbak:sem:provider:{provider}` (`ZSET`) + CPS Token Bucket `bakbak:rl:provider:{provider}:cps`.
- On provider `429`/`503`, worker sets a shared Redis cooldown key (`bakbak:cooldown:provider:{provider}`) so all replicas defer past `cooldownUntil + jitter` without thundering-herd retries.
