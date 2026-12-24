# BakBak.ai — Security, Compliance & Automated QA Specification

**Owner:** Security & QA Specialist (under Kalpataru, Engineering Lead)  
**Architecture Baseline:** Next.js 15 App Router Modular Monolith (`src/modules/*`) + External BullMQ/Redis Worker Pool (`src/workers/`) + PostgreSQL/Prisma (`prisma/`) + Object Storage (S3/R2/Vercel Blob) + Sarvam AI (Bulbul TTS / Saaras STT) + Exotel Telephony (proposed; subject to provider validation).

> **Verification Notice:** `AGENTS.md`, `docs/requirements/BakBak-PRD-v1.md`, and `docs/requirements/7-Day-Execution-Timeline.md` are not present in this repository. All legal, regulatory, and telecom-carrier requirements in this document are **unverified** and MUST be reviewed and signed off by qualified legal counsel and the telephony/AI providers before production launch.

---

## 1. Threat Model

| Threat Category | Attack Vector / Failure Mode | Impact | Mitigations & Controls |
| :--- | :--- | :--- | :--- |
| **Tenant Isolation & IDOR** | Authenticated user guesses or enumerates `eventId`, `guestId`, `campaignId`, `callId`, `voiceId`, or `rsvpId` across tenant/user boundaries. | Cross-tenant PII disclosure (guest phone numbers, RSVP responses, call transcripts, voice recordings) and unauthorized campaign modification. | Derive `userId` exclusively from verified server-side session (`src/modules/auth`). Enforce ownership scoping on **every** Prisma query (`where: { id, userId }`) inside domain services. |
| **Webhook Spoofing & Replay** | Attacker sends forged HTTP POST requests to `/api/v1/webhooks/*` pretending to be Exotel to falsify `CallStatus` or inject fake RSVPs. | Corrupted RSVP counts, premature call retries, unauthorized state changes. | Validate provider authenticity using the provider's verified mechanism (**do not assume HMAC**). Persist `WebhookEvent` with unique `(provider, providerEventId)` and reject/no-op duplicate or out-of-order state transitions. |
| **PII & Recording Leakage** | Guest phone numbers (`phoneE164`), names, call transcripts, or audio recordings exposed in logs, error responses, or public buckets. | Privacy violation, regulatory exposure, credential/data leakage. | Private object storage buckets with short-lived signed URLs. Extend `REDACTED_KEYS` in `src/shared/logging/logger.ts` to cover all PII/secret fields. Mask internal errors in `src/shared/api/api-response.ts`. |
| **Voice Cloning & Impersonation Abuse** | Malicious user uploads unauthorized third-party voice samples (`src/modules/voices`) to clone another person's voice. | Fraud, harassment, reputational harm, account suspension. | Require explicit speaker consent attestation (`VoiceConsent`) before activation, restrict to owning `userId`, rate-limit creation, and add mandatory AI-disclosure greeting. |
| **Unbounded Spend & DoS** | Massive guest imports, infinite retries, or concurrent call storms exhaust Sarvam AI credits, Exotel balance, or DB connections. | Financial drain, telephony bans, queue starvation. | Enforce per-tenant quotas, Redis rate limiting and concurrency semaphores (`REDIS_URL`), hard timeouts/circuit breakers, and provider billing caps. |

---

## 2. Security Checklist

- **Auth & Sessions (`src/modules/auth`):** `AUTH_SECRET` >= 32 bytes; `HttpOnly`, `Secure` (prod), `SameSite=Lax` cookies; fail closed (`401`) on protected routes; rate-limit auth endpoints.
- **Authorization & RBAC:** Server-side `userId` ownership check on every service/repository operation; strict Zod `.strict()` schemas (`src/shared/validation/validation.ts`).
- **Secrets & PII Redaction:** `.env*` gitignored; `.env.example` placeholders only; `src/shared/logging/logger.ts` redacts all secrets & PII; private object storage with signed URLs.
- **Webhook Validation (`src/modules/webhooks`):** Verify Exotel's actual supported callback auth mechanism (e.g., IP allowlist + `CustomField` token; do not assume HMAC) before enqueueing; deduplicate via `WebhookEvent`.
- **Pre-Dial Opt-Out & Quiet Hours (`src/modules/compliance`):** Check global/tenant `OptOut` suppression list and quiet-hours window (e.g., 09:00–21:00 IST) before enqueueing and immediately before dialing in `src/workers/`.

---

## 3. Compliance Verification Requirements (Unverified — Requires Legal & Provider Sign-Off)

1. **DPDP Act, 2023 (India):** Lawful basis/consent for host-uploaded guest phone numbers, retention/erasure SLAs for recordings/transcripts, and Data Fiduciary/Processor obligations.
2. **TRAI / DND / DLT Regulations (India):** Call classification (transactional/service vs. promotional), Principal Entity/Header/CLI registration, DND scrubbing, and permitted calling hours.
3. **AI & Recording Disclosures:** Mandatory upfront AI-voice disclosure, recording consent wording, and voice-cloning attestation terms.

---

## 4. Automated QA Strategy (9 Required Test Layers)

| # | Test Layer | Scope & Targets | Tooling |
|---|---|---|---|
| **1** | **Unit Tests** | Zod validation, PII redaction (`logger.ts`), `AppError` mapping, E.164/quiet-hours math, state transitions | Vitest (`tests/unit/**`) |
| **2** | **API / Integration Tests** | Next.js Route Handlers + Prisma service/repository layer | Vitest + ephemeral Postgres/Redis |
| **3** | **Authorization Tests** | Cross-tenant IDOR (`User A` vs `User B`), unauthenticated (`401`), role checks | Vitest authz matrix |
| **4** | **Webhook Tests** | Origin/token validation, duplicate replay, out-of-order `CallStatus` | Vitest (`tests/webhooks/**`) |
| **5** | **Queue / Worker Tests** | BullMQ fan-out, pre-dial opt-out/quiet-hours gate, Redis semaphore | Vitest + Redis + mocked providers |
| **6** | **Failure Recovery Tests** | 5xx/429 backoff, Redis lock expiry, crash mid-job, DLQ routing | Vitest fault injection |
| **7** | **E2E Tests** | Register -> Event -> Guest Import -> Voice -> Campaign -> Webhook -> RSVP Dashboard | Playwright + sandbox |
| **8** | **Regression Tests** | Bug-fix lock-in, API contract snapshots, PII redaction regression | Vitest on every PR |
| **9** | **Controlled Load Tests** | Burst campaign enqueue, concurrent webhooks, Redis semaphore throughput | k6 / Artillery on staging |

---

## 5. Production Acceptance Criteria

Production deployment is **BLOCKED** until:
1. CI gates (`lint`, `typecheck`, `format:check`, `test`, `build`) pass with zero bypassed checks.
2. Authorization/IDOR (Layer 3), Webhook idempotency/auth (Layer 4), and Pre-dial compliance (Layer 5) tests pass.
3. Legal & telecom sign-off obtained for DPDP, TRAI/DND/DLT, Exotel KYC/CLI, and AI disclosures.
4. Health checks (`/api/health`, worker `/health`), structured logging, DLQ alerts, and spend circuit-breakers are active.
5. Staging E2E (Layer 7) and Controlled Load (Layer 9) pass within 48 hours of release.
