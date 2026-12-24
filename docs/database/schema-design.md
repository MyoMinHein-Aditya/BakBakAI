# BakBak.ai — Database Schema & Architecture Design

> **Status:** Phase 0/1 Reference Design (Pre-PRD v1.0)  
> **Owner:** Database Architect (under Kalpataru, Engineering Lead)  
> **Source of Truth:** PostgreSQL via Prisma ORM (`prisma/schema.prisma` — *not yet generated; pending PRD v1.0*)  
> **Note on Unverified Fields:** `AGENTS.md`, `docs/requirements/BakBak-PRD-v1.md`, and `docs/requirements/7-Day-Execution-Timeline.md` are not present in the workspace. Any PRD-dependent field, enum value, default, or business rule is explicitly marked `[UNVERIFIED - Awaiting PRD v1.0]`.

---

## 1. Database ERD

```mermaid
erDiagram
    User ||--o{ Event : "owns"
    User ||--o{ Guest : "owns"
    User ||--o{ VoiceProfile : "owns custom"
    User ||--o{ VoiceConsent : "collects"
    User ||--o{ Campaign : "owns"
    User ||--o{ CallJob : "owns"
    User ||--o{ CallAttempt : "owns"
    User ||--o{ Transcript : "owns"
    User ||--o{ Rsvp : "owns"
    User ||--o{ OptOut : "manages host-scoped"
    User ||--o{ ExportJob : "requests"
    User ||--o{ AuditLog : "acts / owns tenant"

    Event ||--o{ Guest : "includes"
    Event ||--o{ Campaign : "schedules"
    Event ||--o{ CallJob : "scopes"
    Event ||--o{ Rsvp : "tracks"
    Event ||--o{ ExportJob : "exports"
    VoiceProfile ||--o{ Event : "default voice"
    VoiceProfile ||--o{ Campaign : "uses voice"
    VoiceProfile ||--o{ VoiceConsent : "authorized by"

    Campaign ||--o{ CallJob : "dispatches"
    Guest ||--o{ CallJob : "targeted by"
    Guest ||--o| Rsvp : "has per event"

    CallJob ||--o{ CallAttempt : "executes"
    CallAttempt ||--o| Transcript : "produces"
    CallAttempt ||--o{ Rsvp : "informs (latest)"
    CallAttempt ||--o{ OptOut : "triggers"
    CallAttempt ||--o{ WebhookEvent : "correlates"
```

---

## 2. Core Entities & Critical Domain Separation

- **Identity & Voice:** `User` (`users`), `VoiceProfile` (`voice_profiles`), `VoiceConsent` (`voice_consents`).
- **Event & Campaign:** `Event` (`events`), `Guest` (`guests`, `@@unique([eventId, phoneE164])` `[UNVERIFIED - Awaiting PRD v1.0]`), `Campaign` (`campaigns`).
- **Telephony & AI:** `CallJob` (`call_jobs`, `idempotencyKey` unique, `@@unique([campaignId, guestId])`), `CallAttempt` (`call_attempts`, `@@unique([provider, providerCallSid])`), `Transcript` (`transcripts`), `WebhookEvent` (`webhook_events`, `@@unique([provider, providerEventId])`).
- **RSVP, Compliance & Reporting:** `Rsvp` (`rsvps`, `@@unique([eventId, guestId])`), `OptOut` (`opt_outs`, `GLOBAL` + `HOST` scopes), `ExportJob` (`export_jobs`), `AuditLog` (`audit_logs`).

### Domain Invariant: `CallStatus` vs. `RsvpStatus`
- **`CallStatus`:** `QUEUED`, `INITIATED`, `RINGING`, `ANSWERED`, `COMPLETED`, `FAILED`, `BUSY`, `NO_ANSWER`, `CANCELLED`.
- **`RsvpStatus`:** `CONFIRMED`, `DECLINED`, `MAYBE`, `CALLBACK_REQUESTED`, `UNCLEAR`, `PENDING`.
- A `COMPLETED` call **never** automatically sets `RsvpStatus.CONFIRMED`. Ambiguous extractions map to `RsvpStatus.UNCLEAR` with `needsManualReview = true`.

---

## 3. Indexing Strategy & Partial Constraints
- **Uniqueness/Idempotency:** `call_jobs(idempotency_key)`, `call_jobs(campaign_id, guest_id)`, `call_attempts(provider, provider_call_sid)`, `webhook_events(provider, provider_event_id)`, `rsvps(event_id, guest_id)`.
- **Partial Unique Indexes (via raw SQL in Phase 1 migrations):**
  - `opt_outs_global_phone_uq` on `(phone_e164) WHERE scope = 'GLOBAL' AND user_id IS NULL`
  - `opt_outs_host_phone_uq` on `(user_id, phone_e164) WHERE scope = 'HOST' AND user_id IS NOT NULL`
- **Query Indexes:** `call_jobs(status, next_attempt_at)`, `rsvps(user_id, needs_manual_review, status)`, `opt_outs(phone_e164, scope)`, `events(user_id, status, starts_at)`.

---

## 4. Transaction Boundaries & Tenant Isolation
- Every host-owned table includes `user_id` and every repository query MUST filter by `userId: session.userId`.
- **Critical Transactions:**
  1. Campaign launch locks `Campaign`, filters `OptOut`, bulk-inserts `CallJob` + initial `Rsvp(PENDING)`, writes `AuditLog`, then enqueues BullMQ jobs post-commit.
  2. Webhook ingestion inserts `WebhookEvent` (catching unique violation as idempotent no-op), applies monotonic `CallAttempt`/`CallJob` transition, never touching `RsvpStatus.CONFIRMED`.
  3. Transcript persistence updates `Rsvp` only if `source !== 'HOST_MANUAL'` and records `OptOut` if requested.
  4. Manual RSVP override verifies ownership, clears `needsManualReview`, sets `source = 'HOST_MANUAL'`, and logs `AuditLog`.

---

## 5. Migration & Data Lifecycle Strategy
- Use `prisma migrate dev --create-only` to review/augment SQL with partial unique indexes and `CHECK` constraints; deploy via `prisma migrate deploy` in CI/CD (expand-and-contract for zero downtime).
- Soft-delete (`deletedAt`) for `User`/`Event`/`Guest`; `OptOut`, `VoiceConsent`, and `AuditLog` survive soft-deletes.
