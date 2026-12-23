# BakBak.ai — Frontend-Backend Integration Audit

- **Base Path:** `/api/v1` (Auth.js v5 under `/api/auth/*`)
- **Cookie / CORS Model:** Same-origin hosting under Next.js `public/` — `fetch` uses `credentials: "include"` so `HttpOnly`, `SameSite=Lax` Auth.js session cookies work without CORS.

| Frontend Action | Endpoint & Method | Status | Notes |
| :--- | :--- | :---: | :--- |
| Session check | `GET /api/v1/auth/me` | **Implemented** | Returns `{ userId, role, email, name }`. |
| Logout | `POST /api/v1/auth/logout` | **Implemented** | Revokes DB session and clears cookies. |
| Load/create active event | `GET/POST /api/v1/events` | **Implemented** | Auto-picks first event; multi-event selector missing in UI. |
| Update event name/script/voice | `PATCH /api/v1/events/:id` | **Implemented** | Backend accepts both `voiceProfileId` and `defaultVoiceProfileId`. |
| CSV contact import | `POST /api/v1/contacts/import` | **Implemented** | E.164 normalization, deduplication, `<=1MB / 1000 rows`. |
| Voice lookup/save | `GET/POST /api/v1/voices` | **Mismatch** | Frontend exposes Sarvam-specific names instead of 5 logical voice packs. |
| Campaign create & start | `POST /api/v1/campaigns` -> `/:id/start` | **Implemented** | Currently executes bounded `DEMO_SIMULATION` (max 5 guests). |
| RSVP list & manual review | `GET /api/v1/rsvps`, `PATCH /api/v1/rsvps/:id` | **Implemented** | `HOST_MANUAL` + `AuditLog`; strictly separate from `CallStatus`. |
| Dashboard metrics | `GET /api/v1/dashboard/summary` | **Updated** | Backend now supports `?eventId=<id>` for strict event isolation; UI still needs to pass `?eventId=`. |
| Bolna webhook intake | `POST /api/v1/webhooks/bolna` | **Implemented (New)** | Uses `createVoiceProvider` (`bolna`) `normalizeWebhook()` + `WebhookEvent` dedup. |
