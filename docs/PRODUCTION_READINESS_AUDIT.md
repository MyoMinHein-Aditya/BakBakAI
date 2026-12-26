# BakBak.ai — Emergency Production Readiness Audit

**Audit Date:** 2026-12-25 (10:05 IST)  
**Target Deadline:** 2026-12-25 17:00 IST  
**Audited Branch / Commit:** `main` @ `7603439` (`Redeploy with BAKBAK_DB_POOLER_URL`)  
**Audit Scope:** Read-only code, architecture, database, Redis/BullMQ, authentication, telephony/AI providers, Vercel deployment, and build/test verification. Zero source files, schemas, or production data were modified. No secrets are printed.

---

## 1. Executive Summary

BakBak.ai is a **Next.js 15 App Router** modular monolith (`src/`) paired with a **static HTML/CSS/JS frontend** (`public/`), **PostgreSQL/Prisma 7** (`prisma/`), **Auth.js v5** (`next-auth`), **Redis/BullMQ** (`ioredis` + `bullmq`), and telephony adapters for **Demo**, **Bolna V1**, and **Exotel + Sarvam**.

### Primary Root Cause of Production Failure (HTTP 500s)
The deployed Vercel application is failing with **HTTP 500 across almost all API routes** because **`src/config/env.ts` validates the entire `envSchema` on the first database call**:
1. `src/lib/prisma.ts:18` (`getPrisma()`) calls `getServerEnv()`.
2. `src/config/env.ts:14` marks `REDIS_URL` as unconditionally required (`z.string().min(1, "REDIS_URL is required")`), alongside `NEXT_PUBLIC_APP_URL`, `DATABASE_URL`, `AUTH_SECRET` (>=32 chars), and `SARVAM_API_KEY`.
3. Whenever `REDIS_URL` (or `SARVAM_API_KEY` or `DATABASE_URL`, even if `BAKBAK_DB_POOLER_URL` is set) is missing in Vercel, `getServerEnv()` throws `Error: Invalid environment configuration: ...` on the very first Prisma query, causing `withApiHandler` (`src/lib/api-response.ts:22-51`) and `/api/voice/*` routes to return **HTTP 500**.
4. **Even if `REDIS_URL` is set**, if Redis is unreachable or drops, `ioredis` uses `enableOfflineQueue: true` (default) and infinite `retryStrategy` (`src/lib/redis.ts:37-47`), causing `getQueue().add()` in `tryEnqueueDemoCallJobs()` (`src/modules/calls/demo-runner.ts:88`) to hang until serverless timeout (500/504) instead of falling back to `"db-fallback"`.
5. **Crucially:** BullMQ workers in `src/workers/index.ts:30-46` are **Phase 1 stubs** (`processPlaceholderJob`), and `startDemoCampaign()` (`src/modules/calls/calls.service.ts:235-240`) already executes calls against PostgreSQL via `runBoundedDemoSimulation()`. Redis is **not** functionally required for core API CRUD or campaign execution today.

### Demo Readiness Assessment (5:00 PM IST)
- **Demo Mode (`VOICE_PROVIDER=demo`) & Bolna V1 (`VOICE_PROVIDER=bolna`):** **ACHIEVABLE by 5:00 PM IST** (~2–3 hours of targeted P0/P1 fixes + Vercel env provisioning).
- **Live Exotel + Sarvam Mode (`VOICE_PROVIDER=exotel`):** **HIGH RISK / PARTIALLY ACHIEVABLE** — requires Vercel Fluid Compute / WebSocket support (`@vercel/functions` `upgradeWebSocket`), external Exotel Voicebot applet configuration, `vercel.json` cron for `/api/voice/sweep`, fixing `SARVAM_TTS_SPEAKER` / per-call voice profile loading, and live PSTN + Sarvam verification.

---

## 2. Verified Application Architecture

| Component | Status | Implementation Details |
|---|---|---|
| **Next.js 15 App Router** | Implemented (API + Static UI) | `src/app/api/**` hosts all REST & Auth endpoints. `src/app/page.tsx` is a Phase 0 placeholder; `next.config.ts:10-12` rewrites `/` to `public/index.html`. |
| **Frontend UI (`public/*.html`)** | Implemented (Static HTML/JS) | 14 HTML pages (`dashboard.html`, `events.html`, `guests.html`, `voice.html`, `invitation.html`, `launch.html`, `results.html`, etc.) + `public/js/app.js` & `public/js/auth.js`. `test-call.html` is a UI-only stub (`public/README.md:56`). |
| **TypeScript** | Implemented (`ignoreBuildErrors: true`) | `next.config.ts:8` bypasses `tsc` during `next build`. Local `tsc --noEmit` failed due to uninstalled branch deps (`ws`, `@vercel/functions`), stale `.next/types/`, and stale Prisma client prior to `prisma generate`. |
| **PostgreSQL + Prisma 7 (Supabase)** | Implemented | `prisma/schema.prisma` (16 models, 10 enums) matches all 6 migrations in `prisma/migrations/`. Uses `@prisma/adapter-pg` (`src/lib/prisma.ts`). |
| **Redis & BullMQ** | Partially Implemented / Broken | `src/lib/redis.ts` + `src/workers/queues.ts` define 7 queues. `src/workers/index.ts` is a stub (`processPlaceholderJob`). `envSchema` coupling causes HTTP 500s when `REDIS_URL` is absent. |
| **Auth.js v5 + Google OAuth + Password Auth** | Implemented | `src/modules/auth/auth.config.ts` (`strategy: "database"`, `PrismaAdapter`) + `src/modules/accounts/*` (`scrypt` password auth writing shared `Session` rows). |
| **Event & Contact Management + CSV Import** | Implemented (with 1 P2 bug) | `src/modules/events/*`, `src/modules/guests/*`. Soft-deleted guests are silently dropped on CSV re-import. |
| **Voice Profile Management** | Implemented (with 1 P1 bridge bug) | `src/modules/voices/*`. Exotel+Sarvam bridge ignores selected `VoiceProfile` and uses global `SARVAM_TTS_SPEAKER`. |
| **Campaign Creation & Lifecycle** | Implemented (with P1/P2 gaps) | `src/modules/campaigns/*`. Hard-capped at 5 guests (`calls.service.ts:152`); never transitions `ACTIVE` → `COMPLETED`. |
| **Outbound Calling (Demo / Bolna / Exotel)** | Implemented (Demo & Bolna verified; Exotel unverified live) | `src/modules/telephony/factory.ts`. `sarvam` provider is an unimplemented stub (`sarvam.adapter.ts:8-18`). |
| **Sarvam STT / LLM / TTS** | Implemented (with gaps) | `src/modules/voice/sarvam.ts` + `src/modules/voice/session.ts`. Hardcoded `hi-IN`, per-sentence TTS WS, no TTS timeout. |
| **Webhook Intake & Idempotency** | Implemented | `src/modules/webhooks/*`. Uses `WebhookEvent(provider, providerEventId)` + monotonic `STATUS_RANK`. |
| **RSVP, Call Logs, Transcripts, Dashboard** | Implemented (with P2 bugs) | `rsvps`, `calls`, `reports`. Soft-deleted events leak into dashboard counters; `needsManualReview` cleared on `UNCLEAR`. |
| **Billing & Wallet** | Implemented | `src/modules/wallet/index.ts`. Idempotent `WalletTransaction(callAttemptId)` + guarded balance debit. |

---

## 3. Deployment Status (Vercel)

- **`vercel.json`:** Not present. No Vercel Cron is configured for `GET /api/voice/sweep` (`src/app/api/voice/sweep/route.ts:8`).
- **`next.config.ts`:**
  - `typescript: { ignoreBuildErrors: true }` (L8)
  - `serverExternalPackages: ["bullmq", "ioredis"]` (L9)
  - `rewrites()` `/` → `/index.html` (L10–12)
- **Serverless vs. Long-Running Processes:**
  - `src/workers/index.ts` (`Dockerfile.worker`) is a long-running BullMQ worker process and **cannot run on Vercel**.
  - `src/voice-bridge/server.ts` (`npm run voice-bridge`) is a standalone `ws` server for local dev; on Vercel, `src/app/api/voice/media/route.ts` uses `@vercel/functions` `upgradeWebSocket` with `maxDuration = 120` (requires Vercel Fluid Compute / plan supporting 120s + WebSocket upgrades).
  - `POST /api/v1/campaigns/[campaignId]/start` runs `runBoundedDemoSimulation` synchronously inside the serverless request (no `maxDuration` export; uses default timeout).
- **Recent `main` Commits:** `7603439`, `1cf9a78`, `e7b340f`, `329e1a4`, `e974ba1` added `BAKBAK_DB_POOLER_URL` and `BAKBAK_DATABASE_URL` precedence in `src/lib/prisma.ts:20`, **but `src/config/env.ts:10` still requires `DATABASE_URL`**, and `REDIS_URL` + `SARVAM_API_KEY` remain unconditionally required.

---

## 4. Build and Compilation Results

| Check | Command | Exit Code | Result & Notes |
|---|---|---|---|
| **Prisma Validation** | `npx prisma validate` | `0` | **PASS** — `prisma/schema.prisma` is valid. |
| **ESLint** | `npm run lint` | `0` | **PASS** — `No ESLint warnings or errors`. |
| **Unit / Integration Tests** | `npm test -- --run` | `0` | **PASS** — 14 test files, 139 tests passed (`vitest run`). |
| **Prisma Client Generation** | `npx prisma generate` | `0` | **PASS** — Generated Prisma Client v7.10.1. |
| **TypeScript Check** | `npx tsc --noEmit` | `1` | **FAIL** — (1) Local `node_modules` missing `ws`, `@types/ws`, `@vercel/functions` after branch switch (`npm ci` needed); (2) Stale `.next/types/` from prior branch referencing deleted routes; (3) Prior to `prisma generate`, `node_modules/.prisma/client` was stale. |
| **Production Build** | `npm run build` | Not run | Skipped to avoid mutating `.next/` / `node_modules` during read-only audit; `next.config.ts:8` has `ignoreBuildErrors: true`. |

---

## 5. Redis / BullMQ Root Cause Analysis

1. **Primary HTTP 500 Cause (`src/config/env.ts:14` + `src/lib/prisma.ts:18`):**
   - `envSchema` requires `REDIS_URL: z.string().min(1)`.
   - `getPrisma()` calls `getServerEnv()` on the first DB query, validating the entire `envSchema`.
   - If `REDIS_URL` is missing/empty in Vercel, **every DB-backed API route** throws `Invalid environment configuration: REDIS_URL: REDIS_URL is required` → HTTP 500 (`INTERNAL_ERROR` in `withApiHandler`, or unhandled throw in `/api/voice/health` and `/api/voice/sweep`).
2. **Secondary Hang/500/504 Cause (`src/lib/redis.ts:37-47`, `src/workers/queues.ts:129-157`, `src/modules/calls/demo-runner.ts:88`):**
   - `buildRedisOptions()` sets `maxRetriesPerRequest: null`, infinite `retryStrategy`, and leaves `enableOfflineQueue: true` (default).
   - `pingRedis()` uses `sharedConnection` (`bakbak-shared`), while `getQueue()` uses a separate `queueRedisConnection` (`bakbak-bullmq-queues`). If `queueRedisConnection` stalls or disconnects, `queue.add()` hangs indefinitely in the offline queue until Vercel times out instead of falling back to `"db-fallback"`.
   - `new Queue(name, ...)` (`src/workers/queues.ts:149-153`) lacks a `queue.on("error", ...)` listener.
   - `pingRedis()` (`src/lib/redis.ts:111-118`) does not reset `sharedConnection` on timeout.
3. **Role of Redis & Safe Fallback:**
   - `src/workers/index.ts:30-46` only runs `processPlaceholderJob` (stub).
   - `callsService.startDemoCampaign()` (`src/modules/calls/calls.service.ts:232-240`) already executes calls via `runBoundedDemoSimulation()` in PostgreSQL regardless of whether `tryEnqueueDemoCallJobs` returns `"bullmq"` or `"db-fallback"`.
   - Therefore, making `REDIS_URL` optional in `envSchema` (or lazy-checked only in Redis/BullMQ callers) and disabling `enableOfflineQueue` on producer queues immediately eliminates the HTTP 500s without losing any active functionality.

---

## 6. Supabase / Prisma Findings

- **Schema & Migrations:** Zero drift between `prisma/schema.prisma` and all 6 migrations in `prisma/migrations/`.
- **Migration Pooler Bug (`prisma.config.ts:3, 10`):** Checks `process.env.DATABASE_URL || process.env.DIRECT_URL`, meaning `prisma migrate deploy` will use the PgBouncer transaction pooler (`DATABASE_URL`, port 6543) instead of `DIRECT_URL` (port 5432), which can hang or fail advisory locks. Also ignores `BAKBAK_DATABASE_URL` / `BAKBAK_DB_POOLER_URL`.
- **Serverless Connection Exhaustion (`src/lib/prisma.ts:19-23`):** `new PrismaPg({ connectionString })` uses `pg.Pool` default `max: 10` with no `idleTimeoutMillis` or `connectionTimeoutMillis`, risking Supabase pool exhaustion under concurrent Vercel lambdas.
- **Missing SSL Config (`src/lib/prisma.ts:19-23`):** `pg.Pool` has no explicit `ssl` config; Supabase `sslmode=require` without `uselibpqcompat=true` can trigger `SELF_SIGNED_CERT_IN_CHAIN` with `pg` v8.
- **Transaction & Race Gaps:**
  - `chargeCompletedCall` (`src/modules/wallet/index.ts:73`): Concurrent debits for different calls on the same user under `ReadCommitted` can throw unhandled `Error("WALLET_RACE")`.
  - `recordCallOutcome` (`src/modules/webhooks/webhooks.repository.ts:147-210`), `findOrCreateCallJob` (`calls.repository.ts:194-244`), `ensurePendingRsvp` (`calls.repository.ts:325-354`), and `registerAccount` (`accounts.service.ts:27-52`) perform multi-step writes outside `$transaction`.
- **Missing Indexes & Constraints:** Missing `(userId, provider, createdAt)` on `CallAttempt`, `(userId, deletedAt, createdAt)` on `Guest`, `(userId, updatedAt)` on `Rsvp`, case-insensitive email index on `User`, and partial unique index `WHERE deleted_at IS NULL` on `Guest(eventId, phoneE164)`.

---

## 7. Authentication & Security Findings

- **Auth.js v5 + Custom Auth:** `src/modules/auth/auth.config.ts:29-88` uses `PrismaAdapter(prisma)` with `strategy: "database"`, `__Secure-authjs.session-token` in production (`httpOnly: true`, `sameSite: "lax"`). Custom `/api/v1/auth/{register,login}` uses `scrypt` + `timingSafeEqual` and writes compatible `Session` rows.
- **Google OAuth Env Naming:** Uses `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` (`src/config/env.ts:19-20`), **not** `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET`.
- **In-Memory Brute-Force Lockout (`src/modules/accounts/accounts.service.ts:18`):** `failedLogins` `Map` is per-instance and ineffective across Vercel serverless lambdas.
- **Webhook Fail-Open in Non-Production (`src/modules/webhooks/webhooks.service.ts:55-60, 91-96`):** Skips secret verification when `EXOTEL_WEBHOOK_SECRET` / `BOLNA_WEBHOOK_SECRET` is unset and `NODE_ENV !== "production"`. In production, missing secrets cause all webhooks to fail with `401`.
- **Unaudited Impersonation (`src/modules/auth/auth.guard.ts:54-77`):** `x-view-as-user` allows super-admin impersonation without recording the admin's `userId` in audit logs.
- **Unauthenticated `/api/voice/health` (`src/app/api/voice/health/route.ts:8-22`):** Exposes active call count and boolean provider config flags publicly.
- **Missing `Content-Type` check on `parseJsonBody` (`src/lib/validation.ts:28-44`)** and `/api/v1/auth/logout`.

---

## 8. Exotel, Sarvam & Bolna Findings

### Exotel
- Outbound calls (`src/modules/telephony/exotel.adapter.ts:30-151`) POST form-encoded to `/v1/Accounts/{sid}/Calls/connect`.
- **Pre-flight gap (`src/modules/telephony/factory.ts:71-106`):** Does not check `SARVAM_TTS_SPEAKER` or `EXOTEL_WEBHOOK_SECRET` before dialing, so calls can connect and then fail with `503` on `/api/voice/media` or `401` on status callbacks.
- **Localhost callback omission (`exotel.adapter.ts:40-51`):** Omits `StatusCallback` if `NEXT_PUBLIC_APP_URL` is local, with no polling fallback.
- **Unverified hangup endpoint (`exotel.adapter.ts:155-197`):** `hangupExotelCall` notes `ActiveLegs` response shape is unconfirmed against live Exotel API.

### Sarvam
- **Global `SARVAM_API_KEY` requirement (`src/config/env.ts:23`):** Blocks startup in `demo` and `bolna` modes if unset.
- **Placeholder adapter (`src/modules/telephony/sarvam.adapter.ts:8-18`):** `VOICE_PROVIDER=sarvam` throws `ConflictError`.
- **VoiceProfile & Language ignored (`src/voice-bridge/runtime.ts:29, 76-118`, `src/modules/voice/sarvam.ts:36, 123`):** Hardcodes `hi-IN` and global `SARVAM_TTS_SPEAKER`, ignoring `Campaign.voiceProfile`, `Campaign.languageCode`, and `Guest.preferredLanguage`.
- **Per-sentence TTS WebSocket & missing timeout (`src/modules/voice/sarvam.ts:104-168`):** Opens a new WS per sentence with no `done` timeout.
- **Silent STT close (`src/modules/voice/session.ts:183-196`):** Ignores STT `closed` event; call stays open until `MAX_DURATION_REACHED`.

### Bolna V1
- Isolated cleanly via `VOICE_PROVIDER=bolna`, separate `/api/v1/webhooks/bolna`, and `/api/v1/extractions`. Rollback to Bolna V1 is safe and preserves existing campaigns/history.

---

## 9. End-to-End Workflow Findings

1. **5-Guest Hard Cap (`src/modules/calls/calls.service.ts:152, 165`):** Unconditionally caps `maxDemoGuests` to `1..5` even in `LIVE_PROVIDER` mode.
2. **Campaign Never Completes (`calls.service.ts`, `demo-runner.ts`, `webhooks.service.ts`):** Campaigns transition to `ACTIVE` and never automatically transition to `COMPLETED` when all `CallJob`s finish.
3. **Soft-Deleted Guests Dropped on CSV Re-Import (`src/modules/guests/guests.repository.ts:96-113, 146-168`):** `skipDuplicates: true` silently ignores soft-deleted rows hitting `@@unique([eventId, phoneE164])`.
4. **Dashboard Leaks Soft-Deleted Events (`src/modules/reports/reports.service.ts:23-34`):** 8 of 9 `count()` queries omit `event: { deletedAt: null }`.
5. **`needsManualReview` Cleared on `UNCLEAR` (`src/modules/webhooks/webhooks.repository.ts:182-194`):** Sets `needsManualReview: false` even when `extracted === null`.
6. **UI/Backend Mismatches:** `test-call.html` has no backend endpoint; `maxRetries` UI maps 1:1 to `maxAttempts` (`campaigns.service.ts:109`); `voice.html` triggers 37 sequential `POST /api/v1/voices` calls on first visit; `LaunchPage` displays `"Demo run started"` even in `LIVE_PROVIDER` mode.

---

## 10. Security Findings Summary

| Finding | Severity | Location |
|---|---|---|
| Global `envSchema` validation crashes app on missing optional-feature keys | P0 | `src/config/env.ts:10-23`, `src/lib/prisma.ts:18` |
| In-memory login brute-force lockout bypassed across serverless instances | P2 | `src/modules/accounts/accounts.service.ts:18` |
| Webhook auth fails open in non-production when secret unset | P2 | `src/modules/webhooks/webhooks.service.ts:55-60, 91-96` |
| Admin impersonation (`x-view-as-user`) not audit-logged | P2 | `src/modules/auth/auth.guard.ts:54-77` |
| `/api/voice/health` unauthenticated (exposes capacity & config flags) | P3 | `src/app/api/voice/health/route.ts:8-22` |
| Missing `Content-Type: application/json` check in `parseJsonBody` | P3 | `src/lib/validation.ts:28-44` |

---

## 11. Environment Variable Inventory (No Secret Values)

| Variable | Required | Used By | Vercel Required | Status |
|---|---|---|---|---|
| `NODE_ENV` | Default `"development"` | `env.ts`, `prisma.ts`, `auth.config.ts`, `webhooks.service.ts`, `queues.ts` | Auto (`production`) | Managed by Vercel |
| `NEXT_PUBLIC_APP_URL` | Yes (`url`) | `env.ts:5`, `telephony/factory.ts`, `exotel.adapter.ts` | **Yes** | Must be `https://<domain>` |
| `DATABASE_URL` | Yes (`min(1)`) | `env.ts:10`, `prisma.ts:20`, `prisma.config.ts:3` | **Yes** | Required by `envSchema` even if `BAKBAK_DB_POOLER_URL` set |
| `BAKBAK_DB_POOLER_URL` | No | `prisma.ts:20` (1st precedence) | Optional | Runtime override; not in `envSchema` or `prisma.config.ts` |
| `BAKBAK_DATABASE_URL` | No | `prisma.ts:20` (2nd precedence) | Optional | Runtime override; not in `envSchema` or `prisma.config.ts` |
| `DATABASE_SCHEMA` | No | `prisma.ts:22` | Optional | Optional Postgres schema override |
| `DIRECT_URL` | No | `prisma.config.ts:3` | Migrations only | Ignored if `DATABASE_URL` is set (`prisma.config.ts:3`) |
| `REDIS_URL` | Yes (`min(1)`) | `env.ts:14`, `redis.ts:24`, `health/route.ts` | **Yes (currently)** | **P0 Blocker** if missing; causes HTTP 500 across all DB routes |
| `AUTH_SECRET` | Yes (`min(32)`) | `env.ts:17`, `auth.config.ts:37` | **Yes** | Required for Auth.js v5 |
| `AUTH_URL` | No | Auth.js v5 | Recommended | Canonical URL for OAuth callbacks |
| `AUTH_TRUST_HOST` | No (not in `env.ts`) | Auth.js v5 | Auto on Vercel | Required if behind non-Vercel proxy |
| `AUTH_GOOGLE_ID` | No | `auth.config.ts:60` | If Google OAuth | Note: NOT `GOOGLE_CLIENT_ID` |
| `AUTH_GOOGLE_SECRET` | No | `auth.config.ts:61` | If Google OAuth | Note: NOT `GOOGLE_CLIENT_SECRET` |
| `SARVAM_API_KEY` | Yes (`min(1)`) | `env.ts:23`, `telephony/factory.ts`, `voice-bridge/runtime.ts` | **Yes (currently)** | **P0 Blocker** if missing even in `demo`/`bolna` mode |
| `SARVAM_BASE_URL` | Default | `voice-bridge/runtime.ts:26` | No | Default `https://api.sarvam.ai` |
| `SARVAM_STT_MODEL` | Default | `voice-bridge/runtime.ts:27` | No | Default `saaras:v4` |
| `SARVAM_TTS_MODEL` | Default | `voice-bridge/runtime.ts:28` | No | Default `bulbul:v4-flash` |
| `SARVAM_TTS_SPEAKER` | No (runtime required) | `voice-bridge/runtime.ts:29` | If Exotel bridge | Throws 503 on `/api/voice/media` if unset |
| `SARVAM_LLM_MODEL` | Default | `voice-bridge/runtime.ts:30` | No | Default `sarvam-105b-conversations` |
| `VOICE_PROVIDER` | Default `"demo"` | `telephony/factory.ts:50` | Recommended | `demo` \| `bolna` \| `exotel` \| `sarvam` |
| `BOLNA_API_KEY` | No | `telephony/factory.ts`, `extractions/index.ts` | If `bolna` | Required if `VOICE_PROVIDER=bolna` |
| `BOLNA_BASE_URL` | Default | `telephony/factory.ts` | No | Default `https://api.bolna.ai` |
| `BOLNA_AGENT_ID` | No | `calls.service.ts:90` | Optional | Optional fixed agent override |
| `BOLNA_FROM_NUMBER` | No | `telephony/factory.ts:67` | Optional | Verified Bolna caller ID |
| `BOLNA_LLM_MODEL` | Default | `telephony/factory.ts:136` | No | Default `gpt-5.4-mini` |
| `BOLNA_TELEPHONY_PROVIDER` | Default `"plivo"` | `telephony/factory.ts:137` | No | `twilio` \| `plivo` \| `exotel` \| `vobiz` |
| `BOLNA_TELEPHONY_ENABLED` | Default `"false"` | `telephony/factory.ts:55` | If `bolna` | Must be `"true"` for live Bolna |
| `BOLNA_WEBHOOK_SECRET` | No | `webhooks.service.ts:87` | **Yes in prod if `bolna`** | Prod returns 401 if unset |
| `EXOTEL_ACCOUNT_SID` | No | `telephony/factory.ts:79`, `voice-bridge/runtime.ts:33` | If `exotel` | Required for Exotel & `/api/voice/media` |
| `EXOTEL_API_KEY` | No | Same as above | If `exotel` | Also Basic Auth user for `/api/voice/media` |
| `EXOTEL_API_TOKEN` | No | Same as above | If `exotel` | Also Basic Auth pass for `/api/voice/media` |
| `EXOTEL_SUBDOMAIN` | Default | `telephony/factory.ts:96` | No | Default `api.exotel.com` |
| `EXOTEL_CALLER_ID` | No | `telephony/factory.ts:82` | If `exotel` | ExoPhone number |
| `EXOTEL_WEBHOOK_SECRET` | No | `webhooks.service.ts:50`, `voice/sweep/route.ts:10` | **Yes in prod if `exotel`** | Prod returns 401 if unset |
| `EXOTEL_APP_ID` | No | `telephony/factory.ts:83` | If `exotel` | Exotel Voicebot app ID |
| `EXOTEL_TELEPHONY_ENABLED` | Default `"false"` | `telephony/factory.ts:72` | If `exotel` | Must be `"true"` for live Exotel |
| `CALL_PRICE_PAISE` | Default `600` | `wallet/index.ts:14` | No | Paise per started minute |
| `SUPER_ADMIN_EMAILS` | No | `accounts.service.ts`, `auth.guard.ts`, `wallet/index.ts` | Optional | Comma-separated admin emails |
| `SUPER_ADMIN_PASSWORD` | No | `accounts.service.ts:57` | Optional | Bootstraps first admin |
| `MAX_CALL_SECONDS` | Default `60` | `telephony/factory.ts:104`, `voice-bridge/runtime.ts:208` | No | Max call duration |
| `VOICE_MAX_CONCURRENT_CALLS` | Default `5` | `voice/media/route.ts:24`, `voice/health/route.ts:14` | No | Concurrency cap |
| `VOICE_BRIDGE_PORT` / `VOICE_BRIDGE_PUBLIC_URL` | Default `8787` / No | `voice-bridge/server.ts:80` | No (local only) | Unused on Vercel |
| `STORAGE_PROVIDER` / `STORAGE_*` | Default `s3` / No | `env.ts:87-92` | No | Currently unused in `src/` |
| `WORKER_HEALTH_URL` / `LOG_LEVEL` | No / `"info"` | `workers/health.ts`, `logger.ts` | No | Worker / logging |

---

## 12. Complete Issue Register

### P0 — Application Cannot Start / Critical Data or Security Risk

#### ISS-001 (P0): Global `envSchema` Validation Crashes All DB-Backed API Routes When `REDIS_URL` or `SARVAM_API_KEY` or `DATABASE_URL` Is Unset
- **Affected Module:** `config/env`, `lib/prisma`
- **File Path & Lines:** `src/config/env.ts:10-23, 101-126`; `src/lib/prisma.ts:18-20`
- **Observed Error:** HTTP 500 (`INTERNAL_ERROR`) on API routes; `Error: Invalid environment configuration: REDIS_URL: REDIS_URL is required` (and/or `SARVAM_API_KEY`, `DATABASE_URL`).
- **Root Cause:** `getPrisma()` calls `getServerEnv()` on the first DB query, validating the entire `envSchema` at once—even for features not in use (`REDIS_URL` when workers are stubs, `SARVAM_API_KEY` in `demo`/`bolna` mode, `DATABASE_URL` when `BAKBAK_DB_POOLER_URL` is set).
- **Evidence:** `src/lib/prisma.ts:18` (`const { DATABASE_URL, NODE_ENV } = getServerEnv();`), `src/config/env.ts:14` (`REDIS_URL: z.string().min(1)`), `src/config/env.ts:23` (`SARVAM_API_KEY: z.string().min(1)`).
- **User-Visible Impact:** Entire deployed app returns HTTP 500 on login, dashboard, events, contacts, campaigns, and voice routes.
- **Recommended Fix:** Make `REDIS_URL`, `SARVAM_API_KEY`, and `DATABASE_URL` (when `BAKBAK_DB_POOLER_URL` or `BAKBAK_DATABASE_URL` is present) optional in `envSchema`, and validate them lazily inside `getRedisUrl()`, `voice-bridge/runtime.ts`, and `getPrisma()`.
- **Dependencies:** None.
- **Estimated Fix Time:** 30 minutes.
- **Verification Test:** Boot app without `REDIS_URL` and `SARVAM_API_KEY` in `demo` mode; verify `GET /api/v1/auth/me`, `GET /api/v1/events`, and `POST /api/v1/campaigns/[id]/start` succeed without 500.

#### ISS-002 (P0): `ioredis` Offline Queue & Separate Queue Connection Can Hang `POST /campaigns/[id]/start` Until Serverless Timeout
- **Affected Module:** `lib/redis`, `workers/queues`, `calls/demo-runner`
- **File Path & Lines:** `src/lib/redis.ts:37-47, 111-118`; `src/workers/queues.ts:129-157`; `src/modules/calls/demo-runner.ts:76-109`
- **Observed Error:** HTTP 500/504 timeout when `REDIS_URL` is configured but unreachable/stalled.
- **Root Cause:** `buildRedisOptions()` leaves `enableOfflineQueue: true` (default) and sets infinite `retryStrategy`. `pingRedis()` uses `sharedConnection` while `getQueue()` uses a separate `queueRedisConnection` without `queue.on("error")`. If `queueRedisConnection` fails, `queue.add()` hangs indefinitely instead of falling back to `"db-fallback"`.
- **Evidence:** `src/lib/redis.ts:37-47`, `src/workers/queues.ts:149-153`, `src/modules/calls/demo-runner.ts:88`.
- **User-Visible Impact:** Campaign start hangs and fails with 500/504.
- **Recommended Fix:** Set `enableOfflineQueue: false` for producer connections, attach `queue.on("error", ...)`, add a `Promise.race` timeout around `queue.add()`, and reset `sharedConnection` on `pingRedis()` timeout.
- **Dependencies:** None.
- **Estimated Fix Time:** 30 minutes.
- **Verification Test:** Point `REDIS_URL` to an unreachable port; call `POST /api/v1/campaigns/[id]/start` and verify it falls back to `"db-fallback"` within <1s.

#### ISS-003 (P0): `prisma.config.ts` Uses `DATABASE_URL` (Pooler) Before `DIRECT_URL` for Migrations
- **Affected Module:** `prisma`
- **File Path & Lines:** `prisma.config.ts:3, 10`
- **Observed Error:** `prisma migrate deploy` can hang or fail on Supabase PgBouncer transaction pooler (port 6543).
- **Root Cause:** `const databaseUrl = process.env.DATABASE_URL || process.env.DIRECT_URL || undefined;` prioritizes `DATABASE_URL` over `DIRECT_URL`.
- **Evidence:** `prisma.config.ts:3`.
- **User-Visible Impact:** Production migrations fail or lock up during deployment.
- **Recommended Fix:** Reverse precedence to `process.env.DIRECT_URL || process.env.BAKBAK_DATABASE_URL || process.env.DATABASE_URL`.
- **Dependencies:** None.
- **Estimated Fix Time:** 10 minutes.
- **Verification Test:** Run `npx prisma migrate status` with `DATABASE_URL` (6543) and `DIRECT_URL` (5432) set.

#### ISS-004 (P0): Serverless `pg.Pool` Exhaustion & Missing SSL Config for Supabase
- **Affected Module:** `lib/prisma`
- **File Path & Lines:** `src/lib/prisma.ts:19-23`
- **Observed Error:** Connection pool exhaustion or `SELF_SIGNED_CERT_IN_CHAIN` under concurrent Vercel invocations.
- **Root Cause:** `new PrismaPg({ connectionString })` uses `pg.Pool` default `max: 10` with no `idleTimeoutMillis`, `connectionTimeoutMillis`, or `ssl` configuration.
- **Evidence:** `src/lib/prisma.ts:19-23`.
- **User-Visible Impact:** Intermittent 500 database connection errors under load.
- **Recommended Fix:** Pass bounded pool options (`max: 2` or `3`, `idleTimeoutMillis: 10_000`, `connectionTimeoutMillis: 5_000`) and handle Supabase SSL cleanly.
- **Dependencies:** None.
- **Estimated Fix Time:** 20 minutes.
- **Verification Test:** Load-test `/api/v1/health` and `/api/v1/events` against Supabase pooler.

---

### P1 — Main User Workflow Is Blocked

#### ISS-005 (P1): Exotel+Sarvam Voice Bridge Ignores Selected `VoiceProfile` & Language; Fails `503` If `SARVAM_TTS_SPEAKER` Unset
- **Affected Module:** `voice-bridge`, `voice/sarvam`, `telephony/factory`
- **File Path & Lines:** `src/voice-bridge/runtime.ts:29, 76-118`; `src/modules/voice/sarvam.ts:36, 123`; `src/modules/telephony/factory.ts:71-106`
- **Observed Error:** Calls fail with `503` on `/api/voice/media` if `SARVAM_TTS_SPEAKER` is unset, or always speak in Hindi with the global env speaker regardless of user selection.
- **Root Cause:** `getRuntime()` requires global `SARVAM_TTS_SPEAKER`; `loadCall()` does not select `campaign.voiceProfile` or `guest.preferredLanguage`; `sarvam.ts` hardcodes `"hi-IN"`.
- **Evidence:** `src/voice-bridge/runtime.ts:29, 76-118`, `src/modules/voice/sarvam.ts:36, 123`.
- **User-Visible Impact:** Voice profile & language selection on `voice.html` has no effect on Exotel+Sarvam calls.
- **Recommended Fix:** Query `campaign.voiceProfile` and `languageCode` in `loadCall()`, pass speaker/language per `CallSession`, and check `SARVAM_TTS_SPEAKER` fallback in `factory.ts`.
- **Dependencies:** ISS-001.
- **Estimated Fix Time:** 1.5 hours.
- **Verification Test:** Start Exotel call with non-default voice profile and `en-IN`; verify Sarvam STT/TTS receive that speaker and language.

#### ISS-006 (P1): Outbound Campaigns Hard-Capped at 5 Guests Even in Live Mode
- **Affected Module:** `calls`
- **File Path & Lines:** `src/modules/calls/calls.service.ts:152, 165`
- **Observed Error:** Guests 6+ are never dialed in live campaigns.
- **Root Cause:** `Math.min(Math.max(input.maxDemoGuests ?? 5, 1), 5)` is applied unconditionally regardless of `telephonyAdapter.mode`.
- **Evidence:** `src/modules/calls/calls.service.ts:152, 165`.
- **User-Visible Impact:** Any real event with >5 guests cannot call all guests.
- **Recommended Fix:** Apply the 5-guest cap only when `telephonyAdapter.mode === "DEMO"`, and use an explicit configurable limit (or pagination/batching) for `LIVE_PROVIDER`.
- **Dependencies:** None (note Vercel `maxDuration` if running inline).
- **Estimated Fix Time:** 30 minutes.
- **Verification Test:** Create event with 8 guests; launch campaign and verify 8 `CallJob`s are created.

#### ISS-007 (P1): Missing `vercel.json` Cron for `/api/voice/sweep` & Synchronous Campaign Start Timeout Risk
- **Affected Module:** Deployment / `calls` / `voice/sweep`
- **File Path & Lines:** `src/app/api/voice/sweep/route.ts:8`; `src/app/api/v1/campaigns/[campaignId]/start/route.ts:24`
- **Observed Error:** Overdue Exotel calls remain stuck in `IN_PROGRESS` indefinitely without a cron; large live campaigns can exceed serverless `maxDuration`.
- **Root Cause:** No `vercel.json` exists to schedule `/api/voice/sweep`, and `startDemoCampaign` runs `runBoundedDemoSimulation` synchronously inside the `/start` HTTP request.
- **Evidence:** Absence of `vercel.json`; `src/app/api/voice/sweep/route.ts:8`.
- **User-Visible Impact:** Stuck calls and potential `/start` timeouts in production.
- **Recommended Fix:** Add `vercel.json` with a cron for `/api/voice/sweep` (and `maxDuration` for `/api/v1/campaigns/[campaignId]/start`), or offload live campaign execution to an external worker.
- **Dependencies:** `EXOTEL_WEBHOOK_SECRET` configured in Vercel.
- **Estimated Fix Time:** 30 minutes (for `vercel.json`); 4+ hours (for full BullMQ worker implementation).
- **Verification Test:** Trigger `/api/voice/sweep` with bearer token and verify overdue calls close.

#### ISS-008 (P1): TypeScript Compilation (`tsc --noEmit`) Fails & `next.config.ts` Hides Errors
- **Affected Module:** Build / Dependencies
- **File Path & Lines:** `next.config.ts:8`; `src/app/api/voice/media/route.ts:1`; `src/modules/voice/sarvam.ts:1`; `src/voice-bridge/server.ts:7`
- **Observed Error:** `tsc --noEmit` exits with code 1 (`TS2307` for `ws`, `@vercel/functions`, and stale `.next/types/`).
- **Root Cause:** Local `node_modules` out of sync with `main`'s `package.json`; stale `.next/types/` from prior branch; `ignoreBuildErrors: true` in `next.config.ts:8`.
- **Evidence:** `tsc --noEmit` output; `Test-Path node_modules/ws` → `False`.
- **User-Visible Impact:** Type errors can ship silently to production.
- **Recommended Fix:** Run `npm ci` + `npx prisma generate` + clean `.next` and verify `tsc --noEmit` passes before removing `ignoreBuildErrors: true`.
- **Dependencies:** None.
- **Estimated Fix Time:** 15 minutes.
- **Verification Test:** `npm ci && npx prisma generate && npx tsc --noEmit` exits `0`.

---

### P2 — Important Feature Broken or Unreliable

#### ISS-009 (P2): Active Campaigns Never Transition to `COMPLETED`
- **Affected Module:** `calls`, `webhooks`
- **File Path & Lines:** `src/modules/calls/calls.repository.ts:261-276`; `src/modules/calls/demo-runner.ts:126-222`; `src/modules/webhooks/webhooks.service.ts:139-251`
- **Observed Error:** Campaigns remain `ACTIVE` forever after all `CallJob`s reach terminal states.
- **Root Cause:** No completion check updates `Campaign.status = "COMPLETED"` and `completedAt` after the final `CallJob` finishes.
- **Evidence:** Code inspection of `calls.service.ts`, `demo-runner.ts`, `webhooks.service.ts`.
- **User-Visible Impact:** Dashboard and campaign list always show finished campaigns as `ACTIVE`.
- **Recommended Fix:** Check remaining non-terminal `CallJob`s after `runBoundedDemoSimulation` and in `applyWebhook` when a job becomes terminal; transition campaign to `COMPLETED` if 0 remain.
- **Dependencies:** None.
- **Estimated Fix Time:** 45 minutes.
- **Verification Test:** Complete all calls in a campaign and assert `campaign.status === "COMPLETED"`.

#### ISS-010 (P2): Dashboard Counters Leak Soft-Deleted Events
- **Affected Module:** `reports`
- **File Path & Lines:** `src/modules/reports/reports.service.ts:23-34`
- **Observed Error:** Deleted events' guests, campaigns, calls, and RSVPs still appear in dashboard totals.
- **Root Cause:** Only `totalEvents` filters `deletedAt: null`; the other 8 `count()` queries omit `event: { deletedAt: null }` (and `guest.deletedAt: null` where applicable).
- **Evidence:** `src/modules/reports/reports.service.ts:23-34`.
- **User-Visible Impact:** Inaccurate dashboard metrics after deleting test events.
- **Recommended Fix:** Add `event: { deletedAt: null }` to all event-scoped counts in `getDashboardSummary`.
- **Dependencies:** None.
- **Estimated Fix Time:** 20 minutes.
- **Verification Test:** Soft-delete an event with guests/calls/RSVPs and assert dashboard counters exclude them.

#### ISS-011 (P2): Soft-Deleted Guests Silently Dropped on CSV Re-Import
- **Affected Module:** `guests`, `prisma/schema.prisma`
- **File Path & Lines:** `src/modules/guests/guests.repository.ts:96-113, 146-168`; `prisma/schema.prisma:302`
- **Observed Error:** Re-importing a CSV containing a previously deleted guest reports `0` imported, `0` duplicates, `0` errors, and does not restore the guest.
- **Root Cause:** `@@unique([eventId, phoneE164])` includes soft-deleted rows, while `findExistingPhonesInEvent` filters `deletedAt: null`, causing `createMany({ skipDuplicates: true })` to silently skip them.
- **Evidence:** `src/modules/guests/guests.repository.ts:96-113, 155-166`.
- **User-Visible Impact:** Deleted guests cannot be re-imported via CSV.
- **Recommended Fix:** Either query soft-deleted matches in `importContactsCsv` and restore them, or migrate `guests_event_id_phone_e164_key` to a partial unique index `WHERE deleted_at IS NULL`.
- **Dependencies:** None.
- **Estimated Fix Time:** 45 minutes.
- **Verification Test:** Delete a guest, re-import CSV with that phone, and verify guest is restored.

#### ISS-012 (P2): `needsManualReview` Cleared When Extraction Is `UNCLEAR` / `null`
- **Affected Module:** `webhooks`
- **File Path & Lines:** `src/modules/webhooks/webhooks.repository.ts:182-194`
- **Observed Error:** Calls with `guestTurns < 2` or failed LLM extraction have `needsManualReview` forced to `false`.
- **Root Cause:** `recordCallOutcome` unconditionally sets `needsManualReview: false` on both `update` and `create`.
- **Evidence:** `src/modules/webhooks/webhooks.repository.ts:182-194`.
- **User-Visible Impact:** Unclear RSVPs are hidden from manual review queues.
- **Recommended Fix:** Set `needsManualReview: extracted === null || extracted.status === "UNCLEAR"`.
- **Dependencies:** None.
- **Estimated Fix Time:** 15 minutes.
- **Verification Test:** Finish a call with `guestTurns < 2` and verify `rsvp.needsManualReview === true`.

#### ISS-013 (P2): Missing `$transaction` & Race Conditions in Wallet, Webhooks, and CallJobs
- **Affected Module:** `wallet`, `webhooks`, `calls`, `accounts`
- **File Path & Lines:** `src/modules/wallet/index.ts:73`; `src/modules/webhooks/webhooks.repository.ts:147-210`; `src/modules/calls/calls.repository.ts:194-244, 325-354`
- **Observed Error:** Potential `WALLET_RACE` error on concurrent calls for the same user, or `P2002` unique constraint errors on concurrent callbacks.
- **Root Cause:** Read-then-create patterns outside `$transaction` and non-serialized wallet debits.
- **Evidence:** Code inspection at cited lines.
- **User-Visible Impact:** Occasional 500s on concurrent webhooks or simultaneous call completions.
- **Recommended Fix:** Wrap `recordCallOutcome` in `$transaction`, use `upsert` / `P2002` retry in `findOrCreateCallJob` & `ensurePendingRsvp`, and handle `WALLET_RACE` cleanly.
- **Dependencies:** None.
- **Estimated Fix Time:** 1.5 hours.
- **Verification Test:** Concurrent webhook delivery tests.

#### ISS-014 (P2): In-Memory Login Brute-Force Lockout & Unaudited Admin Impersonation
- **Affected Module:** `accounts`, `auth`
- **File Path & Lines:** `src/modules/accounts/accounts.service.ts:18`; `src/modules/auth/auth.guard.ts:54-77`
- **Observed Error:** Login lockout does not persist across serverless instances; `x-view-as-user` impersonation leaves no audit trail.
- **Root Cause:** `failedLogins` uses a process-local `Map`; `resolveViewAs` does not emit an `AuditLog` entry.
- **Evidence:** `src/modules/accounts/accounts.service.ts:18`, `src/modules/auth/auth.guard.ts:54-77`.
- **User-Visible Impact:** Weakened brute-force protection and missing admin auditability.
- **Recommended Fix:** Back login attempts with Redis (when available) or DB, and log `actor.impersonatedBy` on `x-view-as-user` mutations.
- **Dependencies:** Redis (optional).
- **Estimated Fix Time:** 1 hour.
- **Verification Test:** Verify 5 failed logins lock across simulated instances; verify audit log on impersonation.

#### ISS-015 (P2): Sarvam TTS Per-Sentence WebSocket, Missing Timeout, & Ignored STT Close
- **Affected Module:** `voice/sarvam`, `voice/session`
- **File Path & Lines:** `src/modules/voice/sarvam.ts:104-168`; `src/modules/voice/session.ts:183-196`
- **Observed Error:** Extra per-sentence latency; potential hung `say()` if Sarvam TTS never sends `final`; silent dead-air if STT closes mid-call.
- **Root Cause:** `speak()` opens a new WS per sentence without a completion timeout; `onStt` ignores `event.type === "closed"`.
- **Evidence:** `src/modules/voice/sarvam.ts:104-168`, `src/modules/voice/session.ts:183-196`.
- **User-Visible Impact:** Sluggish or stalled live voice conversations.
- **Recommended Fix:** Add a per-sentence TTS timeout and handle `event.type === "closed"` in `onStt`.
- **Dependencies:** None.
- **Estimated Fix Time:** 45 minutes.
- **Verification Test:** Simulate STT socket close and stalled TTS socket in unit tests.

#### ISS-016 (P2): BullMQ Workers Are Phase 1 Stubs (`processPlaceholderJob`)
- **Affected Module:** `workers`
- **File Path & Lines:** `src/workers/index.ts:30-46, 65`
- **Observed Error:** External worker container logs `"Phase 1 foundation stub"` and does not execute calls.
- **Root Cause:** Real job handlers were never wired into `src/workers/index.ts`.
- **Evidence:** `src/workers/index.ts:30-46`.
- **User-Visible Impact:** Cannot offload large campaigns to background workers yet.
- **Recommended Fix:** Post-demo: wire `call-execution` worker to `telephonyAdapter.initiateCall`.
- **Dependencies:** External worker host + Redis.
- **Estimated Fix Time:** 4–6 hours (post-demo).
- **Verification Test:** Enqueue job and verify worker dials and updates `CallJob`.

---

### P3 — Minor Issue or Improvement

#### ISS-017 (P3): `maxRetries` UI vs `maxAttempts` Backend Mismatch & `SCHEDULED` Status Ignored on Start
- **File Path & Lines:** `public/js/app.js:1246-1250`; `src/modules/campaigns/campaigns.service.ts:109`; `src/modules/calls/calls.service.ts:38, 183`
- **Fix Time:** 20 minutes.

#### ISS-018 (P3): `voice.html` Sends 37 Sequential `POST /api/v1/voices` Requests on First Visit
- **File Path & Lines:** `public/js/app.js:1197-1213`
- **Fix Time:** 30 minutes (bulk seed or preset migration).

#### ISS-019 (P3): `LaunchPage` Shows `"Demo run started"` Copy Even in `LIVE_PROVIDER` Mode & `test-call.html` Is Disabled
- **File Path & Lines:** `public/js/app.js:1362-1369, 1491-1495`
- **Fix Time:** 15 minutes.

#### ISS-020 (P3): Recording Metadata (`CallAttempt.recordingKey`) Never Populated & `findCallAttemptBySid` Missing `provider` Filter
- **File Path & Lines:** `src/modules/webhooks/webhooks.repository.ts:125-145`; `src/modules/webhooks/webhooks.schemas.ts:6-26, 88-102`
- **Fix Time:** 30 minutes.

#### ISS-021 (P3): Unauthenticated `/api/voice/health` & Missing `Content-Type` Check in `parseJsonBody`
- **File Path & Lines:** `src/app/api/voice/health/route.ts:8-22`; `src/lib/validation.ts:28-44`
- **Fix Time:** 20 minutes.

#### ISS-022 (P3): `VOICE_PROVIDER=sarvam` Stub & Unused `src/modules/ai-speech/index.ts`
- **File Path & Lines:** `src/modules/telephony/sarvam.adapter.ts:8-18`; `src/modules/ai-speech/index.ts:1-5`
- **Fix Time:** N/A (cleanup / future phase).

---

## 13. P0 / P1 / P2 / P3 Prioritization

- **P0 (Immediate Demo Blockers):** `ISS-001`, `ISS-002`, `ISS-003`, `ISS-004`
- **P1 (Core Workflow & Deployment Blockers):** `ISS-005`, `ISS-006`, `ISS-007`, `ISS-008`
- **P2 (Reliability, Accuracy & Security):** `ISS-009`, `ISS-010`, `ISS-011`, `ISS-012`, `ISS-013`, `ISS-014`, `ISS-015`, `ISS-016`
- **P3 (UX Polish & Cleanup):** `ISS-017` through `ISS-022`

---

## 14. Recommended Remediation Sequence (Dependency-Aware)

1. **Step 1 (30m) — Unblock Startup & Eliminate HTTP 500s (`ISS-001`, `ISS-002`):**
   - Decouple `REDIS_URL`, `SARVAM_API_KEY`, and `DATABASE_URL` (when `BAKBAK_DB_POOLER_URL` is set) from global `envSchema` in `src/config/env.ts` and `src/lib/prisma.ts`.
   - Set `enableOfflineQueue: false` + `queue.on("error")` + timeout in `src/lib/redis.ts`, `src/workers/queues.ts`, and `src/modules/calls/demo-runner.ts`.
2. **Step 2 (30m) — Harden Supabase & Migrations (`ISS-003`, `ISS-004`):**
   - Fix `DIRECT_URL` precedence in `prisma.config.ts`.
   - Bound `pg.Pool` (`max: 2–3`, timeouts, SSL) in `src/lib/prisma.ts`.
3. **Step 3 (15m) — Verify Local Build & Types (`ISS-008`):**
   - Run `npm ci && npx prisma generate && npx tsc --noEmit && npm test`.
4. **Step 4 (1h) — Fix Campaign Cap, Completion & Dashboard Accuracy (`ISS-006`, `ISS-009`, `ISS-010`, `ISS-012`):**
   - Lift 5-guest cap in `LIVE_PROVIDER` mode; transition campaigns to `COMPLETED`; filter `deletedAt: null` in `reports.service.ts`; preserve `needsManualReview` on `UNCLEAR`.
5. **Step 5 (1.5h — If Demoing Exotel+Sarvam) — Fix Voice Bridge & Cron (`ISS-005`, `ISS-007`, `ISS-015`):**
   - Load `VoiceProfile` & `languageCode` per call in `voice-bridge/runtime.ts`; add `vercel.json` cron for `/api/voice/sweep`; add TTS timeout & STT close handling.
6. **Step 6 (30m) — Vercel Env Provisioning & Smoke Testing:**
   - Configure all required Vercel env vars, deploy, and execute `docs/PRODUCTION_TEST_CHECKLIST.md`.

---

## 15. Estimated Time Per Blocker

| Issue IDs | Scope | Est. Time |
|---|---|---|
| `ISS-001`, `ISS-002` | Env decoupling + Redis fail-fast | 1.0 hr |
| `ISS-003`, `ISS-004` | `prisma.config.ts` + `pg.Pool` sizing/SSL | 0.5 hr |
| `ISS-008` | `npm ci` + `tsc` verification | 0.25 hr |
| `ISS-006`, `ISS-009`, `ISS-010`, `ISS-012` | Campaign cap, completion, dashboard, RSVP review | 1.75 hr |
| `ISS-005`, `ISS-007`, `ISS-015` | Exotel+Sarvam voice profile/language + `vercel.json` | 2.75 hr |
| `ISS-011`, `ISS-013`, `ISS-014` | CSV restore, transactions, Redis rate-limit | 3.25 hr (post-demo if tight) |
| `ISS-016` | Real BullMQ worker implementation | 4–6 hr (post-demo) |

---

## 16. Test Cases Required for Each Fix

See `docs/PRODUCTION_TEST_CHECKLIST.md` for full executable test cases (`TC-001` through `TC-020`), covering:
- Startup without `REDIS_URL` / `SARVAM_API_KEY` (`TC-001`)
- Unreachable `REDIS_URL` fallback under 1s (`TC-002`)
- Supabase pooled runtime + direct migration (`TC-003`, `TC-004`)
- Auth & Google OAuth (`TC-005`, `TC-006`)
- Event, Guest, CSV re-import, Voice, Campaign >5 guests, Completion, Dashboard (`TC-007`–`TC-014`)
- Bolna V1 & Exotel+Sarvam live call + webhook idempotency + wallet debit (`TC-015`–`TC-020`)

---

## 17. Production Deployment Prerequisites

1. **Vercel Environment Variables:**
   - `NEXT_PUBLIC_APP_URL=https://<your-vercel-domain>`
   - `DATABASE_URL` (Supabase pooler, port 6543, `?pgbouncer=true`) AND `DIRECT_URL` (Supabase direct, port 5432)
   - `AUTH_SECRET` (>= 32 random chars) and `AUTH_URL=https://<your-vercel-domain>`
   - `AUTH_GOOGLE_ID` & `AUTH_GOOGLE_SECRET` (if Google OAuth enabled; add callback URL `{AUTH_URL}/api/auth/callback/google` in Google Cloud Console)
   - `REDIS_URL` (Upstash `rediss://...` if Redis health/queuing enabled; optional after `ISS-001`)
   - `VOICE_PROVIDER` (`demo` | `bolna` | `exotel`)
   - If `bolna`: `BOLNA_TELEPHONY_ENABLED=true`, `BOLNA_API_KEY`, `BOLNA_WEBHOOK_SECRET`
   - If `exotel`: `EXOTEL_TELEPHONY_ENABLED=true`, `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_CALLER_ID`, `EXOTEL_APP_ID`, `EXOTEL_WEBHOOK_SECRET`, `SARVAM_API_KEY`, `SARVAM_TTS_SPEAKER`
2. **Supabase:** All 6 migrations in `prisma/migrations/` applied via `DIRECT_URL`.
3. **Vercel Plan / Fluid Compute:** Required for `/api/voice/media` (`maxDuration = 120` + WebSocket upgrade) if using Exotel+Sarvam on Vercel.

---

## 18. Final Release Blockers

1. **Must fix before any demo:** `ISS-001` (env validation 500s), `ISS-002` (Redis hang/timeout), `ISS-003` (`DIRECT_URL` migration order), `ISS-004` (`pg.Pool` sizing), `ISS-008` (`npm ci` + `tsc` verification).
2. **Must fix before live customer / Exotel demo:** `ISS-005` (per-call `VoiceProfile` & language in Exotel+Sarvam bridge), `ISS-006` (5-guest cap), `ISS-007` (`vercel.json` cron for `/api/voice/sweep`), `ISS-009` (campaign `COMPLETED` transition), `ISS-010` (dashboard soft-delete filter).
