# BakBak.ai — Backend Implementation Status

**Branch:** `be/backend-sprint` (branched from `be/phase1-foundation` `36fc7a4`)  
**Remote:** `https://github.com/MyoMinHein-Aditya/BakBakAI.git` (0 remote refs; empty remote; not pushed awaiting owner approval)  
**Updated:** 2026-12-22

---

## Module Status Summary

| Module / Area | Status | Evidence | Notes |
|---|---|---|---|
| **Phase 0 Foundation** | `IMPLEMENTED` | `src/shared/*`, `src/infrastructure/*`, `src/config/env.ts`, `docs/` | `ok`/`fail`/`withApiHandler`, `AppError`, `validateInput`, PII-redacting `logger`. |
| **Database & Prisma** | `IMPLEMENTED` | `prisma/schema.prisma`, `prisma.config.ts`, `prisma/migrations/20261222112103_mvp_backend_fields/` | 18 PostgreSQL tables; `src/infrastructure/database/prisma.ts` lazy `PrismaPg` singleton. |
| **Auth & Users** | `IMPLEMENTED` | `src/modules/auth/*`, `src/modules/users/*`, `/api/auth/[...nextauth]`, `/api/v1/auth/*` | Auth.js v5 + Google OAuth + DB sessions + `requireAuth` + `UserService`. |
| **Health & Readiness** | `IMPLEMENTED` | `src/app/api/v1/health/route.ts` | Live Postgres (`SELECT 1`) + Redis (`PING`) checks (`200`/`503`). |
| **Redis & BullMQ** | `IMPLEMENTED` | `src/infrastructure/cache/redis.ts`, `src/infrastructure/queue/queues.ts`, `tests/queue-live.test.ts` | 6 queues + `dead-letter`, live Redis verified (`5/5` tests). |
| **Events (`events`)** | `IMPLEMENTED` | `src/modules/events/*`, `src/app/api/v1/events/**`, `tests/events-contacts.test.ts` | CRUD + soft-delete/archive + `userId` isolation. |
| **Contacts (`guests`)** | `IMPLEMENTED` | `src/modules/guests/*`, `src/app/api/v1/contacts/**`, `tests/events-contacts.test.ts` | CRUD + E.164 normalization + CSV import + duplicate detection. |
| **Voices (`voices`)** | `IMPLEMENTED` | `src/modules/voices/*`, `src/app/api/v1/voices/**`, `tests/voices-campaigns.test.ts` | Provider-neutral VoiceProfile CRUD (`SYSTEM` + custom `userId`). |
| **Campaigns (`campaigns`)** | `IMPLEMENTED` | `src/modules/campaigns/*`, `src/app/api/v1/campaigns/**`, `tests/voices-campaigns.test.ts` | CRUD + `ACTIVE`/`PAUSED`/`CANCELLED` lifecycle. |
| **Calls & Demo Engine (`calls`, `telephony`)** | `IMPLEMENTED` | `src/modules/calls/*`, `src/modules/telephony/demo.adapter.ts`, `/api/v1/calls/**`, `.../start`, `tests/calls-rsvps-dashboard.test.ts` | Bounded demo simulation (`<=5` guests, `<=2` concurrent, `<=1` retry), BullMQ + DB fallback, Call Logs APIs. |
| **Webhooks (`webhooks`)** | `IMPLEMENTED` | `src/modules/webhooks/*`, `src/app/api/v1/webhooks/exotel/status/route.ts` | `WebhookEvent` persistence, `(provider, providerEventId)` idempotency, monotonic `CallStatus`. |
| **RSVPs (`rsvps`)** | `IMPLEMENTED` | `src/modules/rsvps/*`, `src/app/api/v1/rsvps/**` | `GET`/`PATCH`, `HOST_MANUAL` review + `AuditLog`, separate from `CallStatus`. |
| **Dashboard (`reports`)** | `IMPLEMENTED` | `src/modules/reports/*`, `src/app/api/v1/dashboard/summary/route.ts` | Live PostgreSQL aggregates scoped to `actor.userId`. |
| **Exotel / Sarvam Live** | `DEFERRED` | `src/modules/telephony/demo.adapter.ts`, `src/modules/ai-speech/index.ts` | Deferred pending credentials/KYC & Aditya's Sarvam work. |
