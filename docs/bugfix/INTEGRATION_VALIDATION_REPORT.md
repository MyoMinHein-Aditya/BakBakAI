# Backend & Database Integration Validation Report

**Date:** 2026-12-23  
**Auditor:** Agent 5 — Backend & Database Integration Engineer  
**Scope:** Read-only backend & database integration audit of core BakBak.ai API routes, auth/ownership scoping, error logs, voice provider adapters, and mock-data check.

---

## 1. Executive Summary

| Check | Status | Notes |
| --- | --- | --- |
| `GET http://127.0.0.1:3000/api/v1/health` | **PASS** | HTTP `200 OK`; `postgres: "ok"`, `redis: "ok"` |
| `.bakbak-dev/web.err.log` (tail 60 lines) | **PASS** | File is 0 bytes (empty, last modified `23-12-2026 14:49:50`); zero active HTTP 500 errors |
| 6 core API routes inspected | **PASS** | All wrapped in `withApiHandler`, all call `requireAuth(request)` |
| `actor.userId` ownership scoping | **PASS** | All list/create/read/update/delete/start operations scope or assert against `actor.userId` |
| `src/modules/voice-providers/bolna.adapter.ts` | **PASS** | Intact (539 lines, 17,968 bytes) |
| `src/modules/voice-providers/sarvam.adapter.ts` | **PASS** | Untouched (1,715 bytes, last modified `23-12-2026 13:54:35`; not opened or edited) |
| Mock data in production API routes | **PASS (with note)** | Zero mock/dummy/fake/stub hits in `src/app/api/v1/**`; note on `POST /campaigns/[campaignId]/start` using `DEMO_SIMULATION` runner |

---

## 2. Runtime Health & Error Log Check

### Health Endpoint
- **Request:** `GET http://127.0.0.1:3000/api/v1/health`
- **Status:** `200 OK`
- **Response:**
  ```json
  {
    "ok": true,
    "data": {
      "status": "ok",
      "service": "bakbak-web",
      "timestamp": "2026-12-23T09:32:36.330Z",
      "checks": { "postgres": "ok", "redis": "ok" }
    }
  }
  ```

### Error Log (`.bakbak-dev/web.err.log`)
- **Size:** `0 bytes`
- **Last Write Time:** `23-12-2026 14:49:50`
- **Result:** No active HTTP 500 errors, unhandled rejections, or stack traces after clean restart.

---

## 3. Core API Route & Auth/Ownership Audit

Every route below uses `withApiHandler` (centralized `AppError` handling + `x-request-id` propagation) and calls `const actor = await requireAuth(request);` before accessing any data.

| Route | Methods | `requireAuth` | `actor.userId` Scoping Mechanism |
| --- | --- | --- | --- |
| `src/app/api/v1/events/route.ts` | `POST`, `GET` | Yes (lines 26, 40) | `eventService.createEvent(actor, input)` creates with `userId = assertActorUserId(actor)`; `eventService.listEvents(actor, filter)` calls `repository.listByUser(userId, filter)` (`where: { userId, deletedAt: null }`). Voice profile accessibility check scopes `OR: [{ isPreset: true }, { userId }]`. |
| `src/app/api/v1/events/[eventId]/route.ts` | `GET`, `PATCH`, `DELETE` | Yes (lines 19, 27, 50) | `eventService.getEventById` / `updateEvent` / `deleteEvent` fetch non-deleted record and call `assertEventOwnership(actor, event)` (`event.userId !== actor.userId && actor.role !== "admin"` → `ForbiddenError`). |
| `src/app/api/v1/contacts/import/route.ts` | `POST` | Yes (line 13) | `guestService.importContactsCsv(actor, input)` calls `assertEventAccess(repository, actor, input.eventId)` before reading existing phones or inserting rows with `userId`. |
| `src/app/api/v1/campaigns/route.ts` | `GET`, `POST` | Yes (lines 14, 25) | `campaignService.listCampaigns(actor, query)` calls `repository.listByUser(userId, query)` (`where: { userId }`). `createCampaign` verifies `event.userId === userId` (or admin), checks voice accessibility, counts eligible guests scoped to `(event.id, event.userId)`, and creates with `userId`. |
| `src/app/api/v1/campaigns/[campaignId]/start/route.ts` | `POST` | Yes (line 10) | `callsService.startDemoCampaign(actor, campaignId, input)` checks `campaign.userId !== actor.userId` → `ForbiddenError`, queries eligible guests scoped to `userId: actor.userId`, and creates/updates call jobs scoped to `userId: actor.userId`. |
| `src/app/api/v1/rsvps/route.ts` | `GET` | Yes (line 9) | `rsvpsService.listRsvps(actor, query)` passes `actor.userId` directly to `prisma.rsvp.findMany` / `count` with `where: { userId, ... }`. |

Additional spot-checks:
- `src/app/api/v1/dashboard/summary/route.ts`: Calls `requireAuth(request)` and delegates to `reportsService.getDashboardSummary(actor, eventId)`.
- `src/app/api/v1/voice-packs/route.ts`: Calls `requireAuth(request)` and returns public metadata mapped from `BOLNA_VERIFIED_VOICE_CATALOG` without leaking provider credentials, raw IDs, or model IDs.

---

## 4. Voice Provider Adapter Integrity

`git status --short -- src/modules/voice-providers/` shows `?? src/modules/voice-providers/` (untracked directory; no tracked diffs).

| File | Size | Last Modified | Status |
| --- | --- | --- | --- |
| `src/modules/voice-providers/bolna.adapter.ts` | 17,968 bytes (539 lines) | `23-12-2026 14:41:25` | Intact — implements `createAgent`, `updateAgent`, `createCall`, `getCallStatus`, `normalizeWebhook`, constant-time webhook auth verification, and `mapBolnaStatusToCallStatus`. |
| `src/modules/voice-providers/sarvam.adapter.ts` | 1,715 bytes | `23-12-2026 13:54:35` | Untouched — verified via file metadata and git status only (contents not read or modified). |

---

## 5. Mock Data Scan

A recursive scan of `src/app/api/v1/**` for `mock|dummy|fake|stub|TODO|FIXME|hardcode` (case-insensitive) returned **0 matches**.

All inspected production API routes read from and write to PostgreSQL via Prisma (`events`, `guests`, `campaigns`, `callJobs`, `rsvps`, `eventAgents`).

**Integration Note (not a mock route, explicit runner behavior):**
- `POST /api/v1/campaigns/[campaignId]/start` invokes `callsService.startDemoCampaign(...)`, which uses `createDemoTelephonyAdapter()` + `runBoundedDemoSimulation(...)` and returns `mode: "DEMO_SIMULATION"` while persisting real `CallJob` records in PostgreSQL. It is not wired to `bolna.adapter.ts` live outbound calling yet.

---

## 6. Remaining Mismatches & Potential 500 / 400 Risks

No active 500 errors were observed in `.bakbak-dev/web.err.log`, and the core routes fail closed via `withApiHandler`. The following minor risks/mismatches are documented for awareness:

1. **Empty query parameter handling mismatch (`campaigns` vs `events`):**
   - `src/app/api/v1/events/route.ts` strips empty query values (`value.trim().length > 0`) before Zod validation.
   - `src/app/api/v1/campaigns/route.ts` passes `Object.fromEntries(request.nextUrl.searchParams.entries())` directly to `validateInput(listCampaignsQuerySchema, ...)`. Clients sending `?status=&eventId=` may trigger a `400 VALIDATION_ERROR` instead of ignoring empty filters.
2. **Admin ownership bypass inconsistency:**
   - `events.service.ts`, `guests.service.ts`, and `campaigns.service.ts` allow `actor.role === "admin"` to bypass `userId` ownership checks.
   - `calls.service.ts` (`startDemoCampaign`, `listCampaignCalls`, `getCallById`) and `rsvps.service.ts` (`updateRsvp`) enforce strict `!== actor.userId` with no admin bypass. (Fail-closed, not a security flaw, but inconsistent behavior for admin accounts.)
3. **Synchronous agent provisioning inside `POST /api/v1/events` and `PATCH /api/v1/events/[eventId]`:**
   - `provisionOrSyncEventAgent` catches voice-provider errors and records `status: "FAILED"` without throwing. However, if `prisma.eventAgent.upsert` / `update` itself encounters a database error, it will propagate to `withApiHandler` and return HTTP `500`.
4. **Live calling vs demo simulation:**
   - `POST /api/v1/campaigns/[campaignId]/start` always runs in `DEMO_SIMULATION` mode rather than dispatching through `createBolnaVoiceProvider()`.
5. **Minor redundant expression in `prismaCampaignRepository.listByUser`:**
   - Lines 95–100 wrap `{ name: { contains: query.search, mode: "insensitive" } }` in a single-element array `.reduce(...)`. Functionally harmless, just redundant code.
