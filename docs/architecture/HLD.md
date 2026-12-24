# BakBak.ai — High-Level Design (HLD)

- **Status:** Draft (Phase 0 / Architecture Foundation)
- **Author:** Principal System Architect (reporting to Kalpataru, Engineering Lead)
- **Source-of-Truth Note:** `AGENTS.md`, `docs/requirements/BakBak-PRD-v1.md`, and `docs/requirements/7-Day-Execution-Timeline.md` are not present in the repository at the time of writing. Any product-level assumption is marked `[UNVERIFIED - Awaiting PRD v1.0]`.

---

## 1. System Context

BakBak.ai is a B2C AI-powered event invitation and RSVP telephony platform. Event hosts create events, upload guest lists, configure voice/invitation scripts, launch outbound calling campaigns, and track guest RSVPs and call outcomes.

### Primary Actors & External Systems
1. **Event Host (Web User):** Interacts with the Next.js 15 App Router web application to manage events, guests, voice configurations, campaigns, and RSVP reports. `[UNVERIFIED - Awaiting PRD v1.0: exact auth flows, multi-tenant/team roles, billing/quota tiers]`
2. **Guest (Callee):** Receives outbound phone calls on PSTN/mobile networks, listens to synthesized invitation audio, and responds verbally or via DTMF `[UNVERIFIED - Awaiting PRD v1.0: DTMF vs conversational turn-taking scope]`.
3. **Telephony Provider (`TelephonyAdapter`):** Places outbound calls, streams or plays audio, and delivers call lifecycle webhooks (initiated, ringing, answered, completed, failed, recording URL). **Exotel** is proposed in `src/config/env.ts`, but its exact call-flow/streaming capabilities remain unverified.
4. **AI Speech & NLU Provider (`SpeechAdapter`):** **Sarvam AI** (Bulbul TTS, Saaras STT; owned by Aditya) handles text-to-speech synthesis, speech-to-text transcription, and/or RSVP intent extraction. Real-time bidirectional audio streaming compatibility between Exotel and Sarvam is **unverified** and must not be assumed.
5. **Object Storage:** S3-compatible / Cloudflare R2 / Vercel Blob (`STORAGE_PROVIDER` in `src/config/env.ts`) for storing synthesized voice prompts, call recordings, and exportable reports `[UNVERIFIED - Awaiting PRD v1.0: retention policy and recording consent rules]`.

---

## 2. Component & Data-Flow Architecture

```mermaid
flowchart LR
    Host["Event Host (Browser)"]
    Guest["Guest (PSTN / Mobile)"]

    subgraph Vercel["Vercel Platform (Stateless Web & API)"]
        NextApp["Next.js 15 App Router UI"]
        ApiRoutes["Thin API Routes (/api/v1/*)"]
        WebhookRoutes["Fast-Ack Webhook Routes (/api/v1/webhooks/*)"]
        DomainCore["Modular Backend Core (src/modules/*)"]
    end

    subgraph DataLayer["Managed Data & Coordination"]
        PG[("PostgreSQL + Prisma (Source of Truth)")]
        Redis[("Redis (Cache, Locks, Rate Limits, BullMQ)")]
        ObjStore[("Object Storage (S3 / R2 / Blob)")]
    end

    subgraph WorkerHost["External Container Host (Long-Lived)"]
        WorkerPool["Node.js/TS BullMQ Worker Pool (src/workers/*)"]
        TelephonyAdp["TelephonyAdapter (Exotel Proposed)"]
        SpeechAdp["SpeechAdapter (Sarvam AI)"]
    end

    TelephonyExt["Telephony Provider (Exotel)"]
    SarvamExt["Sarvam AI APIs (Bulbul / Saaras)"]

    Host -->|"HTTPS"| NextApp
    Host -->|"REST /api/v1/*"| ApiRoutes
    ApiRoutes --> DomainCore
    WebhookRoutes -->|"Verify + Enqueue + 200 OK"| Redis
    DomainCore -->|"Read/Write"| PG
    DomainCore -->|"Rate Limit / Cache / Enqueue"| Redis
    DomainCore -->|"Signed URLs"| ObjStore

    Redis -->|"BullMQ Jobs"| WorkerPool
    WorkerPool -->|"Read/Write State"| PG
    WorkerPool -->|"Locks / Coordination"| Redis
    WorkerPool -->|"Store Audio/Recordings"| ObjStore

    WorkerPool --> TelephonyAdp
    WorkerPool --> SpeechAdp
    TelephonyAdp <-->|"REST / Webhooks / Media"| TelephonyExt
    SpeechAdp <-->|"HTTPS (TTS / STT)"| SarvamExt
    TelephonyExt <-->|"PSTN Voice"| Guest
    TelephonyExt -->|"Status / Recording Webhooks"| WebhookRoutes
```

---

## 3. Web vs. Worker Runtime Split

BakBak.ai explicitly separates **stateless request/response workloads** from **long-lived, stateful, or retry-heavy orchestration**:

| Concern | Vercel (Web & API) | External Worker Pool (`src/workers/*`) |
| :--- | :--- | :--- |
| **Runtime** | Next.js 15 App Router (Serverless / Node.js runtime) | Dedicated Node.js 22+ / TypeScript container process |
| **Responsibilities** | SSR/UI rendering, Auth, Zod validation, Rate limiting, CRUD APIs (`/api/v1/*`), Campaign trigger enqueueing, Fast-ack webhook ingestion (`/api/v1/webhooks/*`) | Campaign fan-out, Outbound call dialing, TTS pre-generation, STT transcription, RSVP intent extraction, Retry/backoff scheduling, Compliance/DND enforcement, Report generation |
| **Execution Profile** | Short-lived (<10s–60s), HTTP-triggered, horizontally auto-scaled | Long-lived, queue-driven (BullMQ), concurrency-controlled, graceful `SIGTERM` shutdown |
| **Why Split?** | Vercel serverless functions have execution timeouts, cold starts, and cannot hold persistent BullMQ connections or long-running call/media state machines reliably. | External workers safely manage rate-limited telephony dialing, exponential backoff retries, multi-step AI pipelines, and potential persistent media/WebSocket sessions if ever needed. |

---

## 4. Data Ownership & Coordination Boundaries

1. **PostgreSQL (via Prisma ORM) is the single source of truth** for all durable business entities: users, events, guests, voice profiles, campaigns, call attempts, RSVP records, compliance/opt-out lists, and webhook audit logs.
2. **Redis is ephemeral coordination infrastructure** used strictly for BullMQ job queues, distributed locks, sliding-window/token-bucket rate limiting, and short-lived coordination state.
3. **Invariant:** If Redis is flushed or restarted, no committed RSVP, guest, or call outcome is lost because all terminal and milestone states are persisted in PostgreSQL.

---

## 5. Failure Boundaries & Resilience

| Failure Boundary | Failure Mode | Mitigation & Recovery Strategy |
| :--- | :--- | :--- |
| **Webhook Ingestion** | Slow downstream processing causes Telephony provider to time out and retry webhooks | **Fast-Ack Pattern:** Webhook route verifies authenticity, persists/enqueues job, and returns `200 OK` (<500ms). Worker processes asynchronously with PostgreSQL idempotency checks. |
| **Telephony Provider Outage / 429s** | Exotel (or active provider) rejects calls or times out | `TelephonyAdapter` normalizes errors; BullMQ applies bounded exponential backoff + jitter; campaign-level concurrency cap prevents throttling. |
| **Sarvam AI Latency / Failure** | Bulbul TTS or Saaras STT fails or exceeds latency budget | Pre-synthesize static/templated invitation segments before dialing where possible `[UNVERIFIED - Awaiting PRD v1.0]`. On STT/NLU failure, persist audio recording reference in PG and mark RSVP as `UNCLEAR` for human review. |
| **Worker Process Crash** | Container OOM or deployment restart mid-job | BullMQ stalled-job recovery re-queues active jobs. All worker handlers must be idempotent (keyed by `idempotencyKey` / `providerCallSid`). |
| **PII & Secret Leakage** | Phone numbers, guest names, or API keys logged in errors | Centralized PII-redacting logger (`src/shared/logging/logger.ts`) + Zod-validated env (`src/config/env.ts`) + standardized `AppError` / `fail()` responses. |
