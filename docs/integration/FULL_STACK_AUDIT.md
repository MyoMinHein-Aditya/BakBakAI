# BakBak.ai — Full-Stack Audit

**Date:** 2026-12-23  
**Branch:** `feat/integration` (base `af85880`)  
**Scope:** End-to-end inspection of frontend (`public/`), API routes (`src/app/api/`), domain modules (`src/modules/`), workers (`src/workers/`), database (`prisma/`), environment config, and live local runtime.

## 1. Architecture Summary

| Layer | Implementation | Status |
|---|---|---|
| Frontend | Static HTML/CSS/JS in `public/` (`index.html`, `login.html`, `event.html`, `guests.html`, `voice.html`, `invitation.html`, `test-call.html`, `launch.html`) + `public/js/app.js` + `public/css/app.css` | PARTIAL (gaps in multi-event UX, voice packs, `?eventId=` scoping) |
| Web/API | Next.js 15.5.31 App Router (`src/app/api/auth/*`, `src/app/api/v1/*`) | PARTIAL (runtime 500 due to `.next/` corruption + missing event-agent routes) |
| Auth | Auth.js v5 (`next-auth@5.0.0-beta.32`, Google OAuth + Prisma Adapter) + Email/Password (`POST /api/v1/auth/login`, `POST /api/v1/auth/register`) with PostgreSQL `sessions` | IMPLEMENTED (pending migration deploy on `:5433`) |
| Database | PostgreSQL 16 (Docker `bakbak-postgres` on `localhost:5433`) + Prisma 7.10.1 (`@prisma/adapter-pg`) | PARTIAL (1 pending migration: `20261223084500_add_user_password_hash`; missing `EventAgent` model) |
| Queue / Worker | Redis (`localhost:6379`) + BullMQ worker pool (`src/workers/index.ts`, health on `:4000`) | PARTIAL (workers only run `processPlaceholderJob` stub) |
| Voice Providers | `src/modules/voice-providers/` (`bolna.adapter.ts`, `sarvam.adapter.ts`, `demo.voice-provider.ts`, `factory.ts`) | PARTIAL (no `createAgent`/`updateAgent`; `calls.service.ts` still hardcodes demo adapter) |
| Webhooks | `POST /api/v1/webhooks/bolna` & `POST /api/v1/webhooks/exotel/status` | PARTIAL (Bolna webhook doesn't persist `Transcript` or extract `Rsvp`) |

## 2. Live Runtime Health Probe (2026-12-23 14:26 IST)

| Service / Port | Reachable | Finding |
|---|---|---|
| Next.js Web (`:3000`) | YES | `GET /api/v1/health` returned **HTTP 500** due to missing `./chunks/vendor-chunks/next.js` |
| Worker Health (`:4000`) | YES | Listening; running Phase 1 placeholder processor |
| Host PostgreSQL (`:5432`) | YES | Local Windows PostgreSQL — **do not touch** |
| Docker PostgreSQL (`:5433`) | YES | 2/3 migrations applied; `20261223084500_add_user_password_hash` pending |
| Redis (`:6379`) | YES | Healthy |

## 3. Environment Keys Present (Values Redacted)

- Configured: `DATABASE_URL`, `DIRECT_URL`, `REDIS_URL`, `AUTH_SECRET`, `AUTH_URL`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`, `VOICE_PROVIDER=bolna`, `BOLNA_API_KEY`, `BOLNA_BASE_URL`, `BOLNA_TELEPHONY_ENABLED=true`, `SARVAM_API_KEY`, `SARVAM_BASE_URL`.
- Empty / not set: `BOLNA_AGENT_ID`, `BOLNA_FROM_NUMBER`, `BOLNA_WEBHOOK_SECRET`, `BOLNA_VOICE_*`, `SARVAM_VOICE_*`.
