# BakBak.ai — Architecture Decision Records (ADRs)

- **Status:** Active (Phase 0 / Architecture Foundation)
- **Author:** Principal System Architect (reporting to Kalpataru, Engineering Lead)
- **Note:** Decisions marked `[UNVERIFIED - Awaiting PRD v1.0]` depend on product specifications not yet present in the repository.

---

## ADR-001: Modular Monolith in `src/modules/` over Microservices
- **Status:** Accepted
- **Decision:** Structure the backend as a **Modular Monolith** inside `src/modules/` with strict barrel exports (`index.ts`), service/repository separation, and zero business logic in Next.js route handlers.
- **Rationale:** Single TypeScript codebase, shared Zod schemas and `AppError` types, atomic PostgreSQL transactions across modules, fast local dev and CI without premature microservice overhead.

## ADR-002: Vercel Web/API + Separate External Node.js/TS Worker Process
- **Status:** Accepted
- **Decision:** Deploy the Next.js 15 web app and thin API/webhook routes on **Vercel**, and run a **separate, long-lived Node.js/TypeScript Worker Pool** (`src/workers/*`) on an external container host, connected via PostgreSQL and Redis (BullMQ).
- **Rationale:** Outbound telephony campaigns require rate-limited fan-out, durable retries, BullMQ queue consumers, and multi-step TTS/STT pipelines that exceed Vercel serverless execution limits.

## ADR-003: PostgreSQL (Source of Truth) vs. Redis (Ephemeral Coordination)
- **Status:** Accepted
- **Decision:** **PostgreSQL + Prisma ORM** is the sole source of truth for all durable business state. **Redis** is restricted to BullMQ queues, distributed locks, rate limiting, and short-lived caching/coordination.

## ADR-004: Provider Adapter Pattern (`TelephonyAdapter` & `SpeechAdapter`)
- **Status:** Accepted
- **Decision:** Hide all external vendor protocols behind explicit TypeScript interfaces—`TelephonyAdapter` in `src/modules/telephony/` and `SpeechAdapter` in `src/modules/ai-speech/`. Real-time compatibility between Exotel and Sarvam AI is never assumed without evidence.

## ADR-005: Separation of `calls` (Telephony Execution) and `rsvps` (Guest Intent)
- **Status:** Accepted
- **Decision:** Model `CallStatus` (`QUEUED`, `INITIATED`, `RINGING`, `ANSWERED`, `COMPLETED`, `FAILED`, `BUSY`, `NO_ANSWER`, `CANCELLED`) separately from `RsvpStatus` (`CONFIRMED`, `DECLINED`, `MAYBE`, `CALLBACK_REQUESTED`, `UNCLEAR`, `PENDING`). A `COMPLETED` call must never automatically become `CONFIRMED` RSVP.

## ADR-006: Unresolved Decisions (Pending Technical Validation & PRD v1.0)

| ID | Topic | Open Question / Blocker | Owner / Dependency |
| :--- | :--- | :--- | :--- |
| **OPEN-001** | **Exotel vs. Alternative Telephony** | Does Exotel support the required outbound programmable voice flow, webhook guarantees, and KYC/DLT readiness in India? `[UNVERIFIED - Awaiting PRD v1.0]` | Kalpataru + Telephony Spike |
| **OPEN-002** | **Real-Time Streaming vs. Turn-Based Audio** | Can Exotel and Sarvam AI interoperate via low-latency WebSocket streaming, or must v1 use turn-based/pre-recorded + recording-STT? | Aditya (Sarvam) + Architecture Spike |
| **OPEN-003** | **Auth Strategy & Multi-Tenancy** | Email/OTP, OAuth, or magic-link? `[UNVERIFIED - Awaiting PRD v1.0]` | PRD v1.0 |
| **OPEN-004** | **Compliance & Calling Windows** | Exact TRAI/NDNC/DND rules, quiet hours, and call recording consent announcements required for B2C India calls. `[UNVERIFIED - Awaiting PRD v1.0]` | PRD v1.0 + Legal/Compliance |
| **OPEN-005** | **External Worker Hosting & Object Storage** | Which container host (Fly.io, Railway, ECS, etc.) for `src/workers/` and which `STORAGE_PROVIDER` (`s3`, `r2`, `vercel-blob`) for production? | Kalpataru / Infra |
