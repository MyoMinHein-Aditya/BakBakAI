# BakBak.ai — Backend Verification Report (Phase 1–4)

**Verifier:** Agent 6 — Independent Verifier (6A Security + 6B API/Integration QA)  
**Date:** 2026-12-22  
**Scope:** Full integrated backend (`lint`, `tsc`, `test`, `build`) + targeted security & API contract review of Phase 2–4 modules (`events`, `guests`, `voices`, `campaigns`, `calls`, `webhooks`, `rsvps`, `reports`, and `/api/v1/**`).

---

## 1. Executive Summary

- **Overall Gate Status:** **PASS (No P0 / P1 blockers)**
- **Checks:** `npm run lint` (0), `npx tsc --noEmit` (0), `npm test` (90/90 passed across 10 test files), `npm run build` (0).
- **Security & Contract Findings:** 0 P0, 0 P1, 3 P2 (non-blocking hardening/hygiene items).

---

## 2. Integrated Command Verification

| Check | Command | Exit Code | Result Summary |
| :--- | :--- | :---: | :--- |
| Lint | `npm run lint` | `0` | `✔ No ESLint warnings or errors` (notes `next lint` deprecation notice for Next.js 16) |
| Typecheck | `npx tsc --noEmit` | `0` | Clean — 0 TypeScript errors |
| Test Suite | `npm test` (`vitest run`) | `0` | **10 test files passed, 90 tests passed, 0 failed, 0 skipped** (Duration: `6.35s`) |
| Production Build | `npm run build` (`next build`) | `0` | Compiled & generated 16/16 static pages; 1 non-fatal BullMQ optional-dependency warning (`@valkey/valkey-glide`) |

### Test Files Executed (`vitest run`)
- `tests/logger-redaction.test.ts` (4 tests)
- `tests/auth-foundation.test.ts` (18 tests)
- `tests/auth-js-security.test.ts` (24 tests)
- `tests/voices-campaigns.test.ts` (6 tests)
- `tests/events-contacts.test.ts` (6 tests)
- `tests/api-contract.test.ts` (11 tests)
- `tests/foundation.test.ts` (3 tests)
- `tests/calls-rsvps-dashboard.test.ts` (6 tests)
- `tests/queue-live.test.ts` (5 tests)
- `tests/queue-foundation.test.ts` (7 tests)

---

## 3. Security & API Contract Review

| Control Area | Status | Evidence |
| :--- | :--- | :--- |
| **`requireAuth(request)` on protected routes** | PASS | All protected `/api/v1/**` routes (`auth/me`, `events`, `events/[eventId]`, `contacts`, `contacts/[contactId]`, `contacts/import`, `voices`, `voices/[voiceId]`, `campaigns`, `campaigns/[campaignId]`, `campaigns/[campaignId]/start`, `pause`, `resume`, `cancel`, `calls`, `calls/[callId]`, `campaigns/[campaignId]/calls`, `rsvps`, `rsvps/[rsvpId]`, `dashboard/summary`) invoke `requireAuth(request)`. Exceptions (`health`, `auth/logout`, `webhooks/exotel/status`) are intentionally unauthenticated. |
| **`actor.userId` ownership scoping** | PASS | Services (`events.service.ts`, `guests.service.ts`, `voices.service.ts`, `campaigns.service.ts`, `calls.service.ts`, `rsvps.service.ts`, `reports.service.ts`) scope queries by `actor.userId` and enforce ownership checks before reads/mutations (`ForbiddenError` / `NotFoundError`). |
| **`CallStatus` vs `RsvpStatus` separation** | PASS | `prisma/schema.prisma` defines separate `CallStatus` and `RsvpStatus` enums. `runSingleDemoJob` (`src/modules/calls/demo-runner.ts:155-161`) and `ensurePendingRsvp` (`src/modules/calls/calls.repository.ts:292-321`) never auto-confirm RSVP on `COMPLETED` calls; new RSVPs default to `PENDING` with `needsManualReview: true`, and `HOST_MANUAL` RSVPs are preserved. |
| **Bounded demo execution** | PASS | `startDemoCampaign` (`src/modules/calls/calls.service.ts:86`) clamps `maxDemoGuests` to `1..5`; `demo-runner.ts:6-7` enforces `DEMO_MAX_CONCURRENT_CALLS = 2` and `DEMO_MAX_RETRIES = 1` (`maxAttempts = 2`). |
| **Webhook idempotency & ordering** | PASS | `processExotelStatusWebhook` (`src/modules/webhooks/webhooks.service.ts:81-147`) deduplicates by `(provider, providerEventId)` when `processedAt !== null` and guards out-of-order callbacks via monotonic `STATUS_RANK`. |
| **Secret non-exposure & Zod validation** | PASS | `withApiHandler` / `fail()` (`src/shared/api/api-response.ts:22-51`) returns structured `AppError` payloads or generic `INTERNAL_ERROR` without stack traces or env secrets. Request bodies and query params are validated via `parseJsonBody` / `validateInput` with module Zod schemas. |

---

## 4. Findings (P0 / P1 / P2)

### P2-1: Webhook secret verification is bypassed when `EXOTEL_WEBHOOK_SECRET` is unset
- **Severity:** P2
- **Module:** `webhooks`
- **File / Line:** `src/modules/webhooks/webhooks.service.ts:40-47` (`verifyExotelWebhookSecret`)
- **Repro:** Send `POST /api/v1/webhooks/exotel/status` without `x-exotel-webhook-secret` / `Authorization` headers when `EXOTEL_WEBHOOK_SECRET` is undefined or empty.
- **Expected vs Actual:**
  - *Expected:* In `NODE_ENV === "production"`, missing `EXOTEL_WEBHOOK_SECRET` should fail closed (`UnauthorizedError` or config error) so callbacks cannot be forged.
  - *Actual:* `if (!secret) { return; }` allows unauthenticated webhook requests regardless of `NODE_ENV`.
- **Suggested Fix:** Fail closed when `process.env.NODE_ENV === "production"` and `EXOTEL_WEBHOOK_SECRET` is unset/empty, while keeping optional bypass only for non-production local/demo environments.
- **Blocks Next Phase?** No.

### P2-2: `OptOut` table not yet checked during `startDemoCampaign` guest selection
- **Severity:** P2
- **Module:** `calls` / `compliance`
- **File / Line:** `src/modules/calls/calls.repository.ts:154-174` (`findEligibleGuests`)
- **Repro:** Create an `OptOut` record for a guest's `phoneE164`, then start a campaign for that event.
- **Expected vs Actual:**
  - *Expected:* Opted-out phone numbers (`GLOBAL` or `HOST`-scoped) are excluded before dialing.
  - *Actual:* `findEligibleGuests` checks `isEligible: true` and `deletedAt: null` only; `src/modules/compliance/index.ts` is not yet wired into `calls`.
- **Suggested Fix:** Wire `compliance` opt-out filtering into `findEligibleGuests` / `startDemoCampaign` before live telephony integration.
- **Blocks Next Phase?** No.

### P2-3: `next build` emits BullMQ optional dependency warning (`@valkey/valkey-glide`)
- **Severity:** P2
- **Module:** `calls` / `workers` / Next.js config
- **File / Line:** `src/infrastructure/queue/queues.ts` imported via `src/modules/calls/demo-runner.ts:4` into `src/app/api/v1/calls/route.ts`
- **Repro:** Run `npm run build`.
- **Expected vs Actual:**
  - *Expected:* Clean webpack compilation without module-resolution warnings.
  - *Actual:* `Module not found: Can't resolve '@valkey/valkey-glide' in '.../node_modules/bullmq/dist/esm/classes'`.
- **Suggested Fix:** Add `serverExternalPackages: ["bullmq", "ioredis"]` to `next.config.*` so Next.js treats BullMQ as a server-external package.
- **Blocks Next Phase?** No.
