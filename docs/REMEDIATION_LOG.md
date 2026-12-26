# BakBak.ai — Remediation Log

**Branch:** `fix/exotel-sarvam-prod-readiness` (branched from `main` @ `7603439`)  
**Date:** 2026-12-25  
**Scope:** Runtime stability (P0), Exotel + Sarvam live call readiness (P0/P1), and application workflow fixes (P1/P2). **Bolna V1 remains completely untouched and frozen.**

---

## Summary of Fixes

| Issue ID | Severity | Changed Files | Summary & Evidence | Tests | Status |
|---|---|---|---|---|---|
| `ISS-001` | P0 | `src/config/env.ts`, `src/lib/prisma.ts`, `src/voice-bridge/runtime.ts` | Made `REDIS_URL`, `SARVAM_API_KEY`, and `DATABASE_URL` (when `BAKBAK_DB_POOLER_URL` / `BAKBAK_DATABASE_URL` is set) optional in `envSchema`, validating lazily in `getPrisma()`, `getRedisUrl()`, and `getRuntime()`. Eliminates global HTTP 500s on DB-backed routes when optional-feature keys are unset. | `tests/remediation.test.ts` (`parseEnv` test), `tests/foundation.test.ts`, `tests/auth-foundation.test.ts` | **FIXED (Verified Locally)** |
| `ISS-002` | P0 | `src/lib/redis.ts`, `src/workers/queues.ts`, `src/modules/calls/demo-runner.ts` | Set `enableOfflineQueue: false` on `bakbak-bullmq-queues`, attached `queue.on("error")` listener, added 1500ms timeout around `queue.add()` in `tryEnqueueDemoCallJobs`, and reset stale `sharedConnection` on `pingRedis()` failure. Prevents serverless hangs when Redis is unreachable. | `tests/remediation.test.ts` (`tryEnqueueDemoCallJobs` < 2s fallback), `tests/queue-foundation.test.ts` | **FIXED (Verified Locally)** |
| `ISS-003` | P0 | `prisma.config.ts` | Prioritized `DIRECT_URL` over `BAKBAK_DATABASE_URL` and `DATABASE_URL` so `prisma migrate deploy` uses the direct session connection instead of PgBouncer transaction mode. | `npx prisma validate`, `npm run build` | **FIXED (Verified Locally)** |
| `ISS-004` | P0 | `src/lib/prisma.ts` | Bounded `pg.Pool` (`max: 3` in production, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 5_000`) and added Supabase SSL handling (`rejectUnauthorized: false` unless `verify-full`/`verify-ca`). | `npm run build`, `tests/auth-foundation.test.ts` | **FIXED (Verified Locally)** |
| `ISS-005` | P0/P1 | `src/voice-bridge/runtime.ts`, `src/modules/voice/session.ts`, `src/modules/voice/sarvam.ts`, `src/modules/telephony/factory.ts` | `loadCall()` now loads `Campaign.voiceProfile` (`speakerId`, `languageCode`), `Event.defaultVoiceProfile`, and `Guest.preferredLanguage` and passes them per-call to `CallSession` → Sarvam `openSttStream` & `speak`. Removed global `SARVAM_TTS_SPEAKER` crash in `getRuntime()`, and added `EXOTEL_WEBHOOK_SECRET` pre-flight check in production `factory.ts`. | `tests/remediation.test.ts` (`CallSession` STT/TTS options), `tests/exotel-voice.test.ts` | **FIXED (Verified Locally; Live Exotel Pending)** |
| `ISS-015` | P1/P2 | `src/modules/voice/sarvam.ts`, `src/modules/voice/session.ts` | Added 15s timeout to Sarvam TTS `speak()` and handled unexpected STT `closed` events in `CallSession.onStt()` (`BRIDGE_ERROR`). | `tests/remediation.test.ts`, `tests/exotel-voice.test.ts` | **FIXED (Verified Locally)** |
| `ISS-007` | P1 | `vercel.json` | Added `vercel.json` cron (`* * * * *`) for `/api/voice/sweep` and `maxDuration` (`60` for `/api/v1/campaigns/[campaignId]/start`, `120` for `/api/voice/media`). | `npm run build` | **FIXED (Verified Locally; Vercel Deploy Pending)** |
| `ISS-008` | P1 | `package-lock.json` / `node_modules` | Ran `npm ci`, cleaned stale `.next/types`, verified `npx tsc --noEmit` exits `0`. | `npx tsc --noEmit`, `npm run lint`, `npm run build` | **FIXED (Verified Locally)** |
| `ISS-006` | P1 | `src/modules/calls/calls.service.ts` | Lifted 5-guest hard cap in `LIVE_PROVIDER` mode (up to 500 guests), keeping 5-guest cap only for `DEMO_SIMULATION`. | `tests/calls-rsvps-dashboard.test.ts`, `tests/voices-campaigns.test.ts` | **FIXED (Verified Locally)** |
| `ISS-009` | P1 | `src/modules/calls/calls.service.ts`, `src/modules/calls/calls.repository.ts`, `src/modules/webhooks/webhooks.repository.ts` | Added `completeCampaignIfDone` and terminal-job completion check in `updateCallAttemptAndJob` so `Campaign.status` transitions from `ACTIVE` to `COMPLETED` once all jobs finish. | `tests/calls-rsvps-dashboard.test.ts`, `npx tsc --noEmit` | **FIXED (Verified Locally)** |
| `ISS-010` | P1 | `src/modules/reports/reports.service.ts` | Added `event: { deletedAt: null }` filter to all event-scoped counts in `getDashboardSummary()`. | `tests/calls-rsvps-dashboard.test.ts`, `npx tsc --noEmit` | **FIXED (Verified Locally)** |
| `ISS-011` | P1 | `src/modules/guests/guests.repository.ts` | Updated `createMany()` to restore and update soft-deleted guests matching `(eventId, phoneE164)` instead of silently skipping them on CSV re-import. | `tests/events-contacts.test.ts`, `npx tsc --noEmit` | **FIXED (Verified Locally)** |
| `ISS-012` | P1 | `src/modules/webhooks/webhooks.repository.ts` | Preserved `needsManualReview: !extracted` in `recordCallOutcome()` and wrapped transcript + RSVP writes inside `prisma.$transaction`. | `tests/exotel-voice.test.ts`, `npx tsc --noEmit` | **FIXED (Verified Locally)** |
| `ISS-019` | P2 | `public/js/app.js` | Updated `LaunchPage.launchedMarkup()` to display live-call status copy when `lastRunMode === 'LIVE_PROVIDER'`. | `npm run build` | **FIXED (Verified Locally)** |

---

## Bolna V1 Freeze Verification
- `git diff --name-only main` confirms **zero modifications** to:
  - `src/modules/telephony/bolna.adapter.ts`
  - `src/modules/telephony/bolna.agent.ts`
  - `src/app/api/v1/webhooks/bolna/route.ts`
  - `src/modules/extractions/index.ts`
- All 16 tests in `tests/bolna.test.ts` pass unchanged.

---

## Local Verification Summary (Post-Final-Edit)
- `npx tsc --noEmit`: **PASS** (exit code `0`)
- `npm run lint`: **PASS** (exit code `0`, 0 warnings/errors)
- `npm test -- --run`: **PASS** (15 test files, 142/142 tests passed)
- `npm run build`: **PASS** (`prisma generate && next build`, 22/22 static pages, all routes compiled)
