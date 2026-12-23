# BakBak.ai — Root Cause Analysis

## RC-01: Live HTTP 500 on `/api/v1/health`, `/api/v1/contacts`, `/api/v1/rsvps`
- **File / Log:** `.bakbak-dev/web.err.log`
- **Error:** `Error: Cannot find module './chunks/vendor-chunks/next.js'`
- **Root Cause:** `npm run build` (`next build`) was executed while `next dev` was still running on port 3000. Both write to `.next/`, deleting/replacing vendor chunks under the live dev server.
- **Fix:** Stop the running dev server (`end.ps1`) before running `next build`, then restart cleanly (`start.ps1`). Never run `next build` concurrently with `next dev`.

## RC-02: Earlier HTTP 500 on `/api/auth/signin`
- **File:** `src/config/env.ts`
- **Error:** `Invalid environment configuration: AUTH_GOOGLE_ID: String must contain at least 1 character(s)...`
- **Root Cause:** `.env.local` contained empty strings (`=""`) for optional provider keys, which failed Zod `z.string().min(1).optional()`.
- **Fix:** Already resolved via `optionalString` `z.preprocess()` converting empty/whitespace strings to `undefined`. Needs clean dev server restart to take effect in runtime.

## RC-03: Prisma CLI `datasource.url` error & pending migration
- **File:** `prisma.config.ts`, `prisma/migrations/20261223084500_add_user_password_hash/`
- **Root Cause:** `prisma.config.ts` does not load `.env.local` automatically, and `20261223084500_add_user_password_hash` has not yet been applied to Docker PostgreSQL (`localhost:5433`).
- **Fix:** Run `npx prisma migrate deploy` with `DATABASE_URL` pointing to `localhost:5433`.

## RC-04: No Event-Based Automatic Agent Provisioning
- **Files:** `prisma/schema.prisma`, `src/modules/voice-providers/provider-config.ts`, `src/modules/voice-providers/bolna.adapter.ts`, `src/modules/events/events.service.ts`
- **Root Cause:** The system previously required a single global `BOLNA_AGENT_ID` env var. It had no `EventAgent` mapping table, no `POST /v2/agent` / `PUT /v2/agent/{id}` integration, and no event lifecycle hook to provision/update an agent per event.
- **Fix:** Add `EventAgent` table (1:1 per `Event`, unique `(provider, providerAgentId)`), add `createAgent` / `updateAgent` on `VoiceProvider` (`bolna.adapter.ts` + `demo.voice-provider.ts`), make `BOLNA_AGENT_ID` optional, and auto-provision/sync agents idempotently on event creation, update, and retry endpoint.

## RC-05: Campaign Launch Ignores Active `VOICE_PROVIDER`
- **File:** `src/modules/calls/calls.service.ts` (line 67)
- **Root Cause:** `createCallsService()` hardcoded `createDemoTelephonyAdapter()` instead of resolving the configured `VoiceProvider` and passing the event's dedicated `providerAgentId`.
- **Fix:** Wire `VoiceProvider` resolution into call execution, fail closed when a live provider lacks a provisioned agent or required config, and persist real `providerCallId`.

## RC-06: Bolna Webhook Drops Transcripts & RSVP Extraction
- **File:** `src/app/api/v1/webhooks/bolna/route.ts`
- **Root Cause:** Webhook updated `CallAttempt` and `CallJob` status only; it ignored `normalized.transcript` and `normalized.extractedData`.
- **Fix:** Persist `Transcript` and perform conservative RSVP extraction (`CONFIRMED` / `DECLINED` / `UNCLEAR` / `PENDING`, never confirming just because a call was answered).

## RC-07: Frontend Exposes Provider Internals & Leaks Cross-Event Metrics
- **File:** `public/js/app.js`
- **Root Cause:**
  1. `voice.html` displays hardcoded `"Sarvam voice"` / `"Sarvam Bulbul v3"` / 37 speaker slugs instead of the 5 logical voice packs.
  2. `event.html` calls `GET /api/v1/dashboard/summary` without `?eventId=`.
  3. No UI to switch between or create multiple events cleanly.
- **Fix:** Add `GET /api/v1/voice-packs` (5 logical packs, zero provider details), update `voice.html` to show only logical packs, scope dashboard summary by `?eventId=`, and add event switcher + create event modal/form on `event.html`.
