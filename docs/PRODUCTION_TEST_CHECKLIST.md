# BakBak.ai — Production Test Checklist

**Branch:** `main` @ `7603439`  
**Audit Date:** 2026-12-25

---

## 1. Local Static & Unit Verification (Executed During Audit)

| Test ID | Preconditions | Steps | Expected Result | Actual Result | Status | Evidence |
|---|---|---|---|---|---|---|
| `TC-LOCAL-01` | `main` checked out | Run `npx prisma validate` | Exit code 0; schema valid | Exit code 0; `The schema at prisma\schema.prisma is valid` | **PASS** | Audit run |
| `TC-LOCAL-02` | `main` checked out | Run `npm run lint` | Exit code 0; 0 errors/warnings | Exit code 0; `No ESLint warnings or errors` | **PASS** | Audit run |
| `TC-LOCAL-03` | `main` checked out | Run `npm test -- --run` | All Vitest suites pass | Exit code 0; 14 files, 139 tests passed | **PASS** | Audit run |
| `TC-LOCAL-04` | `main` / remediation branch | Run `npx prisma generate && npx tsc --noEmit` | Exit code 0; 0 TS errors | Exit code 0 (0 TS errors after `npm ci` + fixes) | **PASS** | Remediation run |
| `TC-LOCAL-05` | Remediation branch | Run `npm run build` (`prisma generate && next build`) | Exit code 0; production bundle succeeds | Exit code 0; 22/22 static pages & all API routes compiled | **PASS** | Remediation run |

---

## 2. Production & Post-Fix Verification Checklist (To Execute After Remediation)

| Test ID | Preconditions | Steps | Expected Result | Actual Result | Status | Evidence |
|---|---|---|---|---|---|---|
| `TC-001` | `ISS-001` fixed; `REDIS_URL` & `SARVAM_API_KEY` unset; `VOICE_PROVIDER=demo` | Call `GET /api/v1/events` (authenticated) and `GET /api/v1/health` | `/events` returns `200`; `/health` returns `503` degraded (not `500`) without leaking secrets | Pending remediation | **BLOCKED (`ISS-001`)** | `src/config/env.ts:14,23` |
| `TC-002` | `ISS-002` fixed; `REDIS_URL` points to unreachable port | Call `POST /api/v1/campaigns/[id]/start` | Returns `200` within `<2s` using `"db-fallback"` without hanging | Pending remediation | **BLOCKED (`ISS-002`)** | `src/modules/calls/demo-runner.ts:88` |
| `TC-003` | `ISS-003` fixed; `DATABASE_URL` (6543) & `DIRECT_URL` (5432) set | Run `npx prisma migrate status` | Connects via `DIRECT_URL` and reports schema up to date | Pending remediation | **BLOCKED (`ISS-003`)** | `prisma.config.ts:3` |
| `TC-004` | `ISS-004` fixed; Supabase pooler configured | Send 20 concurrent `GET /api/v1/events` requests | All 20 return `200` with no pool exhaustion or SSL errors | Pending remediation | **BLOCKED (`ISS-004`)** | `src/lib/prisma.ts:19-23` |
| `TC-005` | DB + `AUTH_SECRET` configured | `POST /api/v1/auth/register` → `GET /api/v1/auth/me` → `POST /api/v1/auth/logout` | Returns `201`, `200`, `200`; cookie set & revoked | Pending deploy | **PENDING** | `tests/auth-foundation.test.ts` |
| `TC-006` | `AUTH_GOOGLE_ID` & `AUTH_GOOGLE_SECRET` + Google callback URI set | Complete Google OAuth sign-in on `/signin.html` | Redirects to `/dashboard.html` with valid DB `Session` | Pending deploy | **PENDING** | `src/modules/auth/auth.config.ts:59-62` |
| `TC-007` | Authenticated user | Create event on `event.html` (`POST /api/v1/events`) | Returns `201`; event appears in `events.html` | Pending deploy | **PENDING** | `src/modules/events/events.service.ts` |
| `TC-008` | Event exists | Add guest (`POST /api/v1/contacts`) and import CSV (`POST /api/v1/contacts/import`) | Guests created; duplicates counted accurately | Pending deploy | **PENDING** | `src/modules/guests/guests.service.ts` |
| `TC-009` | `ISS-011` fixed; guest soft-deleted | Re-import CSV containing the deleted guest's phone | Guest is restored (`importedCount >= 1`) | Pending remediation | **BLOCKED (`ISS-011`)** | `src/modules/guests/guests.repository.ts:146-168` |
| `TC-010` | Event & guests exist | Select voice on `voice.html`, save script on `invitation.html`, create & start campaign | Campaign created (`201`) and started (`200`) | Pending deploy | **PENDING** | `src/modules/campaigns/campaigns.service.ts` |
| `TC-011` | `ISS-006` fixed; event has 8 eligible guests | Launch campaign in `LIVE_PROVIDER` mode | All 8 guests get `CallJob`s (not capped at 5) | Pending remediation | **BLOCKED (`ISS-006`)** | `src/modules/calls/calls.service.ts:152` |
| `TC-012` | `ISS-009` fixed | Complete all `CallJob`s in a campaign | `Campaign.status` transitions to `COMPLETED` | Pending remediation | **BLOCKED (`ISS-009`)** | `src/modules/calls/calls.repository.ts:261-276` |
| `TC-013` | `ISS-010` fixed | Soft-delete an event with guests, calls, and RSVPs; call `GET /api/v1/dashboard/summary` | Deleted event's counts are excluded from all totals | Pending remediation | **BLOCKED (`ISS-010`)** | `src/modules/reports/reports.service.ts:23-34` |
| `TC-014` | `ISS-012` fixed | Complete a call with `guestTurns < 2` | `Rsvp.needsManualReview === true` | Pending remediation | **BLOCKED (`ISS-012`)** | `src/modules/webhooks/webhooks.repository.ts:182-194` |
| `TC-015` | `VOICE_PROVIDER=bolna`, `BOLNA_TELEPHONY_ENABLED=true`, wallet funded | Start campaign, receive Bolna webhook, poll `/api/v1/extractions` | Call completes, transcript/RSVP saved, wallet debited once | Pending deploy | **PENDING** | `src/modules/telephony/bolna.adapter.ts` |
| `TC-016` | `ISS-005` fixed; `VOICE_PROVIDER=exotel`, Exotel + Sarvam configured | Start campaign with non-default voice profile & `en-IN` | Exotel connects to `/api/voice/media`; Sarvam uses selected speaker & `en-IN` | Pending remediation | **BLOCKED (`ISS-005`)** | `src/voice-bridge/runtime.ts:76-118` |
| `TC-017` | `EXOTEL_WEBHOOK_SECRET` set | POST duplicate status webhook to `/api/v1/webhooks/exotel/status` | First updates status & debits wallet; duplicate is idempotent no-op | Pending deploy | **PENDING** | `src/modules/webhooks/webhooks.service.ts:139-251` |
| `TC-018` | `ISS-007` fixed; overdue `IN_PROGRESS` call exists | Call `GET /api/voice/sweep` with `Bearer EXOTEL_WEBHOOK_SECRET` | Overdue call closed and marked `COMPLETED`/`FAILED` | Pending remediation | **BLOCKED (`ISS-007`)** | `src/app/api/voice/sweep/route.ts` |
| `TC-019` | `ISS-013` fixed | Send 2 concurrent webhooks for different calls on same user | Both debit wallet cleanly without `WALLET_RACE` 500 | Pending remediation | **BLOCKED (`ISS-013`)** | `src/modules/wallet/index.ts:73` |
| `TC-020` | Admin user exists | `POST /api/v1/admin/users/[userId]/wallet` (+1000 paise) | Balance increments; `WalletTransaction` recorded | Pending deploy | **PENDING** | `src/app/api/v1/admin/users/[userId]/wallet/route.ts` |
