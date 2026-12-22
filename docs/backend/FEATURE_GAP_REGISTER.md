# BakBak.ai — Feature Gap Register

> **Note:** `docs/requirements/BakBak-PRD-v1.md` is not present in the workspace; expected functionality below reflects the approved architecture & Backend-First Sprint scope.

| Module / Capability | Expected Functionality | Existing / Implemented | Missing / Deferred | Priority | Owner | Status |
|---|---|---|---|---|---|---|
| **Auth & Users** | Auth.js v5 + Google OAuth + DB sessions + `requireAuth` + `userId` isolation | `src/modules/auth/*`, `users/*`, `/api/v1/auth/*` | Live Google OAuth browser E2E | P0 | Agent 3 | `IMPLEMENTED` |
| **Database & Migrations** | 18-table PostgreSQL schema + Prisma 7 adapter + migrations | `prisma/schema.prisma`, `20261222105001_init`, `20261222112103_mvp_backend_fields` (applied to Docker `bakbak-postgres` on `5433`) | — | P0 | Agent 2 | `IMPLEMENTED` |
| **Events API** | CRUD + archive + ownership | `src/modules/events/*`, `/api/v1/events/**` | — | P0 | Agent 3 | `IMPLEMENTED` |
| **Contacts & CSV Import** | CRUD + E.164 normalization + CSV import + dedup | `src/modules/guests/*`, `/api/v1/contacts/**` | XLSX import (`DEFERRED`) | P0 | Agent 3 | `IMPLEMENTED` |
| **Voice Profiles API** | Provider-neutral VoiceProfile CRUD | `src/modules/voices/*`, `/api/v1/voices/**` | Live Sarvam TTS/cloning (`DEFERRED`) | P0 | Agent 4 | `IMPLEMENTED` |
| **Campaigns API** | CRUD + config + start/pause/resume/cancel | `src/modules/campaigns/*`, `/api/v1/campaigns/**` | Quiet-hours cron (`DEFERRED`) | P0 | Agent 4 | `IMPLEMENTED` |
| **Demo Calling Engine & Call Logs** | Bounded demo execution (`CallJob`, `CallAttempt`) + pre-dial `OptOut` compliance (`P2-2`) | `src/modules/calls/*`, `src/modules/compliance/*`, `telephony/demo.adapter.ts`, `/api/v1/calls/**` | Live Exotel (`DEFERRED`) | P0 | Agent 5 | `IMPLEMENTED` |
| **Webhooks** | `WebhookEvent` intake + idempotency + fail-closed prod secret (`P2-1`) | `src/modules/webhooks/*`, `/api/v1/webhooks/exotel/status` | Live Exotel signature verification (`DEFERRED`) | P1 | Agent 5 | `IMPLEMENTED` |
| **RSVPs & Dashboard** | RSVP CRUD (`HOST_MANUAL` review) + `/api/v1/dashboard/summary` | `src/modules/rsvps/*`, `reports/*`, `/api/v1/rsvps/**`, `/api/v1/dashboard/summary` | Async CSV/XLSX `ExportJob` (`DEFERRED`) | P0 | Agent 5 | `IMPLEMENTED` |
| **Build & Next Config** | Clean `next build` without optional-dep warnings (`P2-3`) | `next.config.ts` (`serverExternalPackages: ["bullmq", "ioredis"]`) | — | P2 | DevOps | `IMPLEMENTED` |
