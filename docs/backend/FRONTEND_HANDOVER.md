# BakBak.ai — Frontend Integration Handover Guide

**Branch:** `be/backend-sprint`  
**Base URL:** `http://localhost:3000` (`NEXT_PUBLIC_APP_URL`)  
**Updated:** 2026-12-22

---

## 1. Prerequisites & Environment Setup (`.env.local`)

Copy `.env.example` to `.env.local` (never commit `.env*` files):
- **Database:** `DATABASE_URL` and `DIRECT_URL` (PostgreSQL 16+). Run `npx prisma migrate deploy` and `npx prisma generate`.
- **Redis:** `REDIS_URL="redis://localhost:6379"` (required for BullMQ queues & `/api/v1/health` readiness).
- **Auth.js v5 + Google OAuth:**
  - `AUTH_SECRET` (minimum 32 random characters).
  - `AUTH_URL="http://localhost:3000"`
  - `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` (Google Cloud OAuth 2.0 Web Client; callback URL: `http://localhost:3000/api/auth/callback/google`).
- **Placeholder/Backend Keys:** `SARVAM_API_KEY="placeholder"` (required by `envSchema` at runtime).

---

## 2. Authentication & Session Usage

BakBak.ai uses **Auth.js v5 (`next-auth@5.0.0-beta.32`)** with **Google OAuth** and **PostgreSQL database sessions** (`HttpOnly`, `SameSite=Lax` cookies).

- **Sign In:** Navigate/redirect to `/api/auth/signin/google` (or use `signIn("google")` from `next-auth/react`).
- **Check Current Session:** `GET /api/v1/auth/me`
  ```json
  { "ok": true, "data": { "userId": "...", "role": "host", "email": "host@example.com", "name": "Host" } }
  ```
- **Sign Out (Revokes DB Session + Clears Cookie):** `POST /api/v1/auth/logout` -> `{ "ok": true, "data": { "loggedOut": true } }`
- **Unauthenticated Requests:** All `/api/v1/*` routes (except `/api/v1/health`, `/api/v1/auth/logout`, `/api/v1/webhooks/*`) return `401` `{ "ok": false, "error": { "code": "UNAUTHORIZED", "message": "Authentication required" } }`.

---

## 3. Standard Response Envelope & Pagination

Every `/api/v1/*` endpoint returns `ApiResponse<T>` with `x-request-id` header:
- **Success:** `{ "ok": true, "data": T, "meta"?: { "page": 1, "limit": 20, "total": 42, "totalPages": 3 } }`
- **Error:** `{ "ok": false, "error": { "code": "VALIDATION_ERROR" | "UNAUTHORIZED" | "FORBIDDEN" | "NOT_FOUND" | "CONFLICT" | "RATE_LIMITED", "message": "...", "details"?: ... } }`
- **Collection Query Params:** `?page=1&limit=20` (max `limit=100`).

---

## 4. API Endpoint Reference & Examples

### Health
- `GET /api/v1/health` -> `200` `{ "ok": true, "data": { "status": "ok", "service": "bakbak-web", "checks": { "postgres": "ok", "redis": "ok" } } }` (`503` if DB or Redis is down).

### Events (`/api/v1/events`)
- `POST /api/v1/events` (`201`): `{ "title": "Diwali Bash", "startsAt": "2026-12-28T18:00:00.000Z", "venueName": "Clubhouse", "languageCode": "hi-IN", "scriptTemplate": "Namaste {{name}}, you are invited!" }`
- `GET /api/v1/events?status=DRAFT&search=Diwali&page=1&limit=20` (`200`)
- `GET /api/v1/events/:eventId` (`200`)
- `PATCH /api/v1/events/:eventId` (`200`)
- `DELETE /api/v1/events/:eventId` (`200`, soft-deletes & sets `ARCHIVED`)

### Contacts / Guests (`/api/v1/contacts`)
- `POST /api/v1/contacts` (`201`): `{ "eventId": "...", "name": "Asha", "phone": "9876543210" }` (auto-normalizes Indian 10-digit numbers to `+91...` E.164).
- `GET /api/v1/contacts?eventId=...&search=...&isEligible=true&page=1&limit=20` (`200`)
- `GET / PATCH / DELETE /api/v1/contacts/:contactId` (`200`)
- `POST /api/v1/contacts/import` (`200`): `{ "eventId": "...", "csvText": "name,phone\nAsha,9876543210\nVikram,+919876543211" }`
  - Returns `{ "importedCount": 2, "duplicateCount": 0, "errorCount": 0, "errors": [] }`.

### Voice Profiles (`/api/v1/voices`)
- `POST /api/v1/voices` (`201`): `{ "name": "Warm Hindi", "languageCode": "hi-IN", "providerVoiceId": "meera" }`
- `GET /api/v1/voices?languageCode=hi-IN&type=SYSTEM&page=1&limit=20` (`200`)
- `GET / PATCH / DELETE /api/v1/voices/:voiceId` (`200`)

### Campaigns (`/api/v1/campaigns`)
- `POST /api/v1/campaigns` (`201`): `{ "eventId": "...", "voiceProfileId": "...", "name": "Wave 1", "languageCode": "hi-IN", "scriptTemplate": "Namaste {{name}}" }`
- `GET /api/v1/campaigns?eventId=...&status=DRAFT&page=1&limit=20` (`200`)
- `GET / PATCH /api/v1/campaigns/:campaignId` (`200`)
- `POST /api/v1/campaigns/:campaignId/start` (`200`): Creates persistent `CallJob`s & runs bounded **DEMO_SIMULATION** (max 5 guests, max 2 concurrent) -> `{ "campaign": ..., "jobsCreated": 5, "mode": "DEMO_SIMULATION" }`.
- `POST /api/v1/campaigns/:campaignId/pause` | `resume` | `cancel` (`200`)

### Call Logs (`/api/v1/calls`)
- `GET /api/v1/calls?campaignId=...&status=COMPLETED&page=1&limit=20` (`200`)
- `GET /api/v1/calls/:callId` (`200`)
- `GET /api/v1/campaigns/:campaignId/calls?page=1&limit=20` (`200`)

### RSVPs (`/api/v1/rsvps`)
- `GET /api/v1/rsvps?eventId=...&status=PENDING&needsManualReview=true&page=1&limit=20` (`200`)
- `PATCH /api/v1/rsvps/:rsvpId` (`200`): `{ "status": "CONFIRMED", "partySize": 2, "notes": "Confirmed via host review" }`
  - Allowed statuses: `CONFIRMED`, `DECLINED`, `MAYBE`, `CALLBACK_REQUESTED`, `UNCLEAR`, `PENDING`.

### Dashboard Summary (`/api/v1/dashboard/summary`)
- `GET /api/v1/dashboard/summary` (`200`):
  ```json
  { "ok": true, "data": { "totalEvents": 1, "totalGuests": 5, "totalCampaigns": 1, "totalCalls": 5, "completedCalls": 3, "failedCalls": 1, "confirmedRsvps": 2, "declinedRsvps": 0, "pendingRsvps": 3 } }
  ```

---

## 5. Known Limitations
1. **Demo Simulation Mode Only:** `POST /api/v1/campaigns/:campaignId/start` runs bounded `DEMO_SIMULATION` (max 5 guests, max 2 concurrent, max 1 retry); no real Exotel calls or live Sarvam TTS/STT audio are executed.
2. **Call vs. RSVP Separation:** Completed simulated calls create `PENDING` (`needsManualReview: true`) RSVPs; they never auto-confirm.
3. **CSV Import:** Synchronous JSON `{ eventId, csvText }` capped at 1 MB / 1,000 rows; XLSX is deferred.
4. **P2 Hardening Backlog:** Webhook `EXOTEL_WEBHOOK_SECRET` fail-closed check in production, `OptOut` pre-dial filtering, and `serverExternalPackages: ["bullmq", "ioredis"]` in `next.config.ts` remain open P2 items.
