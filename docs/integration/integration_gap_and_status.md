# BakBak.ai — Integration Status & Remaining Feature Gap Register

- **Document Path:** `docs/integration/INTEGRATION_GAP_AND_STATUS.md`
- **Author:** Prashant
- **Branch:** `feat/integration` (based on `origin/backend` `14891bc` + `origin/frontend` `35b1112`)
- **Date:** 2026-12-23
- **CI Quality Gates:** `typecheck` PASS | `lint` PASS (0 warnings/errors) | `test` PASS (11/11 files, 99/99 tests) | `build` PASS

---

## 1. Completed MVP Integration Scope (Verified End-to-End)

| # | Area | Implementation Summary | Verification |
| :-: | :--- | :--- | :---: |
| 1 | **Same-Origin Frontend Hosting** | Mounted `origin/frontend` into `public/` and redirected `/` -> `/index.html` (`src/app/page.tsx`) so Auth.js v5 cookies work natively without CORS. | Verified |
| 2 | **Auth.js v5 + Google OAuth** | Wired landing Sign-In link, `/api/v1/auth/me` boot guard across all 6 app pages, sidebar user identity, and `POST /api/v1/auth/logout`. | Verified |
| 3 | **Events Overview & Persistence** | Added `ensureActiveEvent()` (`GET/POST /api/v1/events`), editable event name (`PATCH /api/v1/events/:id`), and live `/api/v1/dashboard/summary` metrics. | Verified |
| 4 | **Guests CSV Import** | Wired `guests.html` upload & paste to `POST /api/v1/contacts/import` with E.164 normalization, deduplication, and real DB guest counts. | Verified |
| 5 | **Voices & Invitation Script** | Wired `voice.html` to `GET/POST /api/v1/voices` + language code mapping (`hi-IN`, `en-IN`, `mr-IN`) and `invitation.html` to `PATCH /api/v1/events/:id`. | Verified |
| 6 | **Test Call & Campaign Launch** | Wired `test-call.html` and `launch.html` to `POST /api/v1/campaigns` -> `POST /api/v1/campaigns/:id/start` (`DEMO_SIMULATION`). | Verified |
| 7 | **Calls & RSVP Manual Review** | Wired live `Completed calls`, `Confirmed RSVPs`, `Pending RSVPs`, and per-guest `PATCH /api/v1/rsvps/:id` updates on `event.html`, keeping `CallStatus` strictly separate from `RsvpStatus`. | Verified |

---

## 2. Remaining Feature Gaps & Deferred Items (Post-MVP / Phase 2)

| # | Gap / Feature | Priority | Owner | Current Behavior & Next Action |
| :-: | :--- | :---: | :--- | :--- |
| 1 | **Dedicated `POST /api/v1/test-calls` Endpoint** | **P1** | Backend Lead | Currently `test-call.html` creates a `Host Test Call` contact and runs a 1-guest demo campaign, which appears in the RSVP list. Add a dedicated `/api/v1/test-calls` route so test calls stay isolated from event guests. |
| 2 | **Campaign Controls UI (`pause` / `resume` / `cancel`) & Call Logs Table** | **P1** | Prashant / Aditya | Backend endpoints exist (`/api/v1/campaigns/:id/pause\|resume\|cancel`, `/api/v1/calls`); add UI controls and a dedicated call-attempt log view in Phase 2. |
| 3 | **Script Placeholder Standardization (`{guest_name}` vs `{{name}}`)** | **P1** | Backend Lead + Prashant | Frontend uses single-brace `{guest_name}` chips while backend docs show `{{name}}`. Align template interpolation before enabling live TTS script rendering. |
| 4 | **Live Sarvam AI Integration (`SARVAM_API_KEY`)** | **P1 (Live)** | Backend Lead + Aditya | Currently uses placeholder key and static Hindi `.mp4` clips. Requires real `SARVAM_API_KEY`, live Bulbul TTS / Saaras STT adapter (`src/modules/ai-speech`), and English/Marathi sample clips. |
| 5 | **Live Exotel Telephony & Production Webhooks (`EXOTEL_*`)** | **P1 (Live)** | Backend Lead | Currently bounded `DEMO_SIMULATION` (max 5 guests, no real dialing). Requires Exotel KYC/CLI, TRAI DLT/DND compliance, live adapter, and `EXOTEL_WEBHOOK_SECRET` fail-closed prod verification. |
| 6 | **Object Storage & Async Report Exports (`STORAGE_*`)** | **P2** | Backend Lead | Deferred for MVP; required for call audio recordings and async CSV/XLSX `ExportJob` downloads. |
| 7 | **XLSX Contact Import** | **P2** | Backend Lead / Prashant | Backend `/api/v1/contacts/import` currently supports synchronous CSV (`<= 1 MB / 1,000 rows`); XLSX support deferred. |
| 8 | **Cross-Tenant IDOR Browser Test (`IT-03`)** | **P1 (QA)** | Prashant | Automated authz tests pass in Vitest (`99/99`); verify manually with a second Google test user before production launch. |
| 9 | **Production Secrets & Deployment Config** | **P0 (Prod)** | DevOps / Backend Lead | Configure production `DATABASE_URL`, `REDIS_URL`, `AUTH_SECRET` (>= 32 chars), and Google OAuth production callback URL on Vercel & worker host (never commit `.env`). |
