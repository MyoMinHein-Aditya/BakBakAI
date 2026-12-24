# BakBak.ai — Frozen Backend API Contracts (`/api/v1/*`)

All endpoints use `withApiHandler`, `requireAuth(request)` (except `/api/v1/health` and `/api/v1/webhooks/*`), Zod validation (`parseJsonBody` / `validateInput`), `ok(data, status, meta)` / `fail(error)` (`ApiResponse<T>`), and strict `actor.userId` ownership scoping.

Pagination query standard: `?page=1&limit=20` (max `limit=100`), returning `meta: { page, limit, total, totalPages }`.

---

## 1. Events (`/api/v1/events`)
- `POST /api/v1/events` -> `201`: `{ title, eventType?, description?, venueName?, venueAddress?, startsAt, endsAt?, timezone?, languageCode?, scriptTemplate, voiceProfileId? }`
- `GET /api/v1/events` -> `200`: paginated list (`status?`, `search?`, `page`, `limit`)
- `GET /api/v1/events/[eventId]` -> `200` (with guest/campaign counts)
- `PATCH /api/v1/events/[eventId]` -> `200`
- `DELETE /api/v1/events/[eventId]` -> `200` (soft-delete `deletedAt` + `status = ARCHIVED`)

## 2. Contacts / Guests (`/api/v1/contacts`)
- `POST /api/v1/contacts` -> `201`: `{ eventId, name, phone, preferredLanguage?, relationshipTag?, maxPartySize?, notes? }` (normalizes phone to E.164, enforces `@@unique([eventId, phoneE164])`)
- `GET /api/v1/contacts` -> `200`: paginated list (`eventId?`, `search?`, `isEligible?`, `page`, `limit`)
- `GET /api/v1/contacts/[contactId]` -> `200`
- `PATCH /api/v1/contacts/[contactId]` -> `200`
- `DELETE /api/v1/contacts/[contactId]` -> `200` (soft-delete `deletedAt`)
- `POST /api/v1/contacts/import` -> `200`: `{ eventId, csvText }` (max 1MB / 1000 rows; validates CSV headers `name,phone`, normalizes E.164, detects duplicates, returns `{ importedCount, duplicateCount, errorCount, errors: Array<{ row, phone?, reason }> }`)

## 3. Voice Profiles (`/api/v1/voices`)
- `POST /api/v1/voices` -> `201`: `{ name, languageCode?, gender?, providerVoiceId?, sampleAudioUrl? }` (provider-neutral config; `type = SYSTEM | CLONED` with `SYSTEM` catalog readable by all, custom owned by `userId`)
- `GET /api/v1/voices` -> `200`: paginated list (`languageCode?`, `type?`, `page`, `limit`)
- `GET /api/v1/voices/[voiceId]` -> `200`
- `PATCH /api/v1/voices/[voiceId]` -> `200` (owner-only for custom profiles)
- `DELETE /api/v1/voices/[voiceId]` -> `200` (owner-only soft-delete)

## 4. Campaigns (`/api/v1/campaigns`)
- `POST /api/v1/campaigns` -> `201`: `{ eventId, voiceProfileId, name, scheduledStartAt?, callingWindowStart?, callingWindowEnd?, timezone?, maxRetries?, retryDelayMinutes?, maxConcurrentCalls?, guestIds? }`
- `GET /api/v1/campaigns` -> `200`: paginated list (`eventId?`, `status?`, `page`, `limit`)
- `GET /api/v1/campaigns/[campaignId]` -> `200`
- `PATCH /api/v1/campaigns/[campaignId]` -> `200` (only in `DRAFT` or `PAUSED`)
- `POST /api/v1/campaigns/[campaignId]/start` -> `200`: validates `Event` + eligible `Guest`s, creates persistent `CallJob`s (bounded to max 5 demo guests by default), runs bounded demo simulation (`<=2` concurrent, `<=1` retry), returns `{ campaign, jobsCreated, mode: "DEMO_SIMULATION" }`
- `POST /api/v1/campaigns/[campaignId]/pause` -> `200` (`RUNNING` -> `PAUSED`)
- `POST /api/v1/campaigns/[campaignId]/resume` -> `200` (`PAUSED` -> `RUNNING`)
- `POST /api/v1/campaigns/[campaignId]/cancel` -> `200` (cancels campaign & `QUEUED` `CallJob`s)

## 5. Call Logs (`/api/v1/calls` & `/api/v1/campaigns/[campaignId]/calls`)
- `GET /api/v1/calls` -> `200`: paginated list (`campaignId?`, `eventId?`, `status?`, `page`, `limit`) with guest, phone, timestamps, `CallStatus`, and linked `RsvpStatus`
- `GET /api/v1/calls/[callId]` -> `200`: `CallJob` + `CallAttempt`s + `Transcript` + `Rsvp`
- `GET /api/v1/campaigns/[campaignId]/calls` -> `200`: paginated calls for campaign

## 6. Webhooks (`/api/v1/webhooks/exotel/status`)
- `POST /api/v1/webhooks/exotel/status` -> `200`: validates shared secret / origin (`EXOTEL_WEBHOOK_SECRET` if configured), persists `WebhookEvent` (`@@unique([provider, providerEventId])`), handles duplicate/out-of-order events idempotently, updates `CallAttempt` & `CallJob` monotonically without auto-confirming `Rsvp`.

## 7. RSVPs (`/api/v1/rsvps`)
- `GET /api/v1/rsvps` -> `200`: paginated list (`eventId?`, `status?`, `needsManualReview?`, `page`, `limit`)
- `PATCH /api/v1/rsvps/[rsvpId]` -> `200`: `{ status, partySize?, notes? }` (`CONFIRMED`, `DECLINED`, `MAYBE`, `CALLBACK_REQUESTED`, `UNCLEAR`, `PENDING`), sets `source = HOST_MANUAL`, `needsManualReview = false`, `reviewedByUserId`, `reviewedAt`, and writes `AuditLog`.

## 8. Dashboard Metrics (`/api/v1/dashboard/summary`)
- `GET /api/v1/dashboard/summary` -> `200`: `{ totalEvents, totalGuests, totalCampaigns, totalCalls, completedCalls, failedCalls, confirmedRsvps, declinedRsvps, pendingRsvps }` (100% live PostgreSQL aggregates scoped to `actor.userId`).
