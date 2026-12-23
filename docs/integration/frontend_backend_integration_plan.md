# BakBak.ai — Frontend & Backend Integration Plan

- **Document Path:** `docs/integration/FRONTEND_BACKEND_INTEGRATION_PLAN.md`
- **Author:** Prashant
- **Audit Mode:** Read-only audit (zero teammate files modified or merged)
- **Audited Commits:**
  - `origin/frontend` — `35b1112` (Static HTML/CSS/Vanilla JS frontend, 7 pages + 37 Hindi voice clips)
  - `origin/backend` — `14891bc` (Next.js 15 App Router backend, Auth.js v5, Prisma/PostgreSQL 16 on Docker port `5433`, Redis/BullMQ, 23 API routes, P2 fixes)
  - `origin/main` — `6f48c31` (`chore: clear repository`)
- **Date:** 2026-12-22

---

## 1. Frontend Module Inventory

**Source:** `origin/frontend` (`35b1112`) — Pure static HTML, CSS (`css/app.css`), and Vanilla JS (`js/app.js`) with no build step and no framework. State is stored locally in `localStorage` (`bakbak.state.v1`). All backend calls target `window.BAKBAK_API || '/api'`.

| Page / File | Step / Role | UI Capabilities & Local State | Current API Calls |
| :--- | :--- | :--- | :--- |
| `index.html` | Landing Page | Marketing hero, sample counters ("5 spots left"), CTA to `event.html` | None |
| `event.html` | Overview | Step progress shell, guest/voice/campaign stats, next-step CTA (`initEvent`) | None (reads `localStorage`) |
| `guests.html` | Step 1: Guests | CSV file upload & paste textarea, client-side CSV parser (`parseGuests`), valid/invalid/duplicate counters (`initGuests`) | None (saves `guests.rows` in `localStorage`) |
| `voice.html` | Step 2: Voice | Language selector (`Hindi`, `English`, `Marathi`), 37 hardcoded Sarvam Bulbul v3 voices (`shubh`..`rupali`), audio preview playback from `assets/voices/<name>.mp4` (`initVoice`) | None (local `.mp4` playback; saves `voice`, `language`, `voiceConfirmed`) |
| `invitation.html` | Step 3: Invitation | Script editor with 6 clickable token chips (`{guest_name}`, `{host_name}`, `{event_name}`, `{event_date}`, `{event_time}`, `{venue}`), live preview bubble, schedule (`when`, `retry`) selectors (`initInvitation`) | None (saves `script`, `scriptSaved`, `schedule`) |
| `test-call.html` | Step 4: Test Call | Test phone input, "Call me now" trigger, 4 manual QA checkboxes gating launch (`initTest`) | `POST /api/test-calls` with `{ phone, voice, language, script }` |
| `launch.html` | Step 5: Launch | Summary stats, 4-step readiness checklist, confirmation checkbox, "Start calling" button (`initLaunch`) | `POST /api/campaigns` with `{ guests, language, voice, script, schedule }` |
| `js/app.js` & `css/app.css` | Core Shell & Logic | Shared sidebar, 5-step progress bar, state helpers (`read`/`write`/`doneMap`), page router via `data-page` | Targets `window.BAKBAK_API || '/api'` |
| `assets/` | Static Media | `logo.svg`, `favicon.svg`, and 37 Hindi voice intro clips (`assets/voices/*.mp4`) | Static local files |

---

## 2. Backend API Inventory

**Source:** `origin/backend` (`14891bc`, `docs/backend/API_CONTRACTS.md`, `docs/backend/FRONTEND_HANDOVER.md`).
- **Base Path:** `/api/v1/*` (plus Auth.js v5 under `/api/auth/*`)
- **Envelope:** `{ ok: true, data: T, meta?: { page, limit, total, totalPages } }` | `{ ok: false, error: { code, message, details? } }`
- **Headers:** `x-request-id` correlation header on all responses.
- **Pagination:** `?page=1&limit=20` (max `limit=100`).
- **Status Separation:** `CallStatus` (`QUEUED | INITIATED | RINGING | ANSWERED | COMPLETED | FAILED | BUSY | NO_ANSWER | CANCELLED`) is strictly separate from `RsvpStatus` (`CONFIRMED | DECLINED | MAYBE | CALLBACK_REQUESTED | UNCLEAR | PENDING`).

| Domain | Method & Endpoint | Auth | Key Input / Output Contract |
| :--- | :--- | :---: | :--- |
| **Health** | `GET /api/v1/health` | Public | Returns `{ status: "ok", service: "bakbak-web", checks: { postgres, redis } }` (`503` if unhealthy) |
| **Auth** | `GET/POST /api/auth/[...nextauth]` | Public | Auth.js v5 (`next-auth@5.0.0-beta.32`) Google OAuth (`/api/auth/signin/google`, callback `/api/auth/callback/google`) |
| **Auth** | `GET /api/v1/auth/me` | Session | Returns `{ userId, role, email, name }` (`401 UNAUTHORIZED` if logged out) |
| **Auth** | `POST /api/v1/auth/logout` | Public/Session | Revokes DB session & clears cookie -> `{ loggedOut: true }` |
| **Events** | `POST /api/v1/events` | Session | `{ title, eventType?, description?, venueName?, venueAddress?, startsAt, endsAt?, timezone?, languageCode?, scriptTemplate, voiceProfileId? }` -> `201` |
| **Events** | `GET /api/v1/events` | Session | Paginated list (`status?`, `search?`, `page`, `limit`) |
| **Events** | `GET / PATCH / DELETE /api/v1/events/[eventId]` | Session | Detail with counts, update, or soft-delete (`ARCHIVED`) |
| **Contacts** | `POST /api/v1/contacts` | Session | `{ eventId, name, phone, preferredLanguage?, relationshipTag?, maxPartySize?, notes? }` (E.164 normalization, unique `[eventId, phoneE164]`) |
| **Contacts** | `GET /api/v1/contacts` | Session | Paginated list (`eventId?`, `search?`, `isEligible?`, `page`, `limit`) |
| **Contacts** | `GET / PATCH / DELETE /api/v1/contacts/[contactId]` | Session | Single contact read, update, or soft-delete |
| **Contacts** | `POST /api/v1/contacts/import` | Session | `{ eventId, csvText }` (max 1 MB / 1,000 rows) -> `{ importedCount, duplicateCount, errorCount, errors }` |
| **Voices** | `POST / GET /api/v1/voices` | Session | `{ name, languageCode?, gender?, providerVoiceId?, sampleAudioUrl? }` (`SYSTEM` readable by all, custom owned by `userId`) |
| **Voices** | `GET / PATCH / DELETE /api/v1/voices/[voiceId]` | Session | Voice profile detail, owner-only update/soft-delete |
| **Campaigns** | `POST / GET /api/v1/campaigns` | Session | `{ eventId, voiceProfileId, name, scheduledStartAt?, callingWindowStart?, callingWindowEnd?, timezone?, maxRetries?, retryDelayMinutes?, maxConcurrentCalls?, guestIds? }` |
| **Campaigns** | `GET / PATCH /api/v1/campaigns/[campaignId]` | Session | Detail / update (`DRAFT` or `PAUSED` only) |
| **Campaigns** | `POST /api/v1/campaigns/[campaignId]/start` | Session | Creates `CallJob`s & runs bounded `DEMO_SIMULATION` (max 5 guests, max 2 concurrent, max 1 retry) -> `{ campaign, jobsCreated, mode }` |
| **Campaigns** | `POST /api/v1/campaigns/[campaignId]/pause` \| `resume` \| `cancel` | Session | State transitions (`RUNNING` <-> `PAUSED`, or `CANCELLED` + cancels queued jobs) |
| **Calls** | `GET /api/v1/calls`, `GET /api/v1/calls/[callId]`, `GET /api/v1/campaigns/[campaignId]/calls` | Session | Paginated `CallJob` logs (`campaignId?`, `eventId?`, `status?`), single call attempts + transcript + RSVP |
| **Webhooks** | `POST /api/v1/webhooks/exotel/status` | Provider Secret | Validates `EXOTEL_WEBHOOK_SECRET`, idempotent `WebhookEvent`, monotonic `CallAttempt`/`CallJob` update (never auto-confirms RSVP) |
| **RSVPs** | `GET /api/v1/rsvps` | Session | Paginated list (`eventId?`, `status?`, `needsManualReview?`, `page`, `limit`) |
| **RSVPs** | `PATCH /api/v1/rsvps/[rsvpId]` | Session | `{ status, partySize?, notes? }` (sets `HOST_MANUAL`, `needsManualReview = false`, writes `AuditLog`) |
| **Dashboard** | `GET /api/v1/dashboard/summary` | Session | Live Postgres counts scoped to `actor.userId` (`totalEvents`, `totalGuests`, `totalCampaigns`, `totalCalls`, `completedCalls`, `failedCalls`, `confirmedRsvps`, `declinedRsvps`, `pendingRsvps`) |

---

## 3. API Mapping (Frontend Flow -> Backend Contracts)

| Frontend Page / Action | Current Frontend Call | Target Backend Endpoint(s) | Required Adapter / Mapping Logic | Status |
| :--- | :--- | :--- | :--- | :---: |
| **Auth Gate (All App Pages)** | None | `GET /api/v1/auth/me`, `/api/auth/signin/google`, `POST /api/v1/auth/logout` | Check session on app load; redirect/show Google Sign-In button on `401`; add Sign Out button in sidebar | **MISSING IN FE** |
| **`event.html` (Overview & Event Setup)** | `localStorage` only | `GET /api/v1/events`, `POST /api/v1/events`, `GET /api/v1/dashboard/summary` | Load or create active `eventId` (requires `title`, `startsAt`, `scriptTemplate`, `languageCode`); populate live stats from `/api/v1/dashboard/summary` | **MISSING IN FE** |
| **`guests.html` (CSV Upload / Paste)** | Client-side `parseGuests` -> `localStorage` | `POST /api/v1/contacts/import`, `GET /api/v1/contacts?eventId=...` | Send `{ eventId, csvText }` to backend; render backend's `importedCount`, `duplicateCount`, `errorCount`, and `errors[]` | **UNWIRED** |
| **`voice.html` (Language & Voice Picker)** | Hardcoded 37 names -> `localStorage` | `GET /api/v1/voices`, `POST /api/v1/voices` (if voice not seeded) | Map language display name (`Hindi` -> `hi-IN`, `English` -> `en-IN`, `Marathi` -> `mr-IN`); resolve selected `providerVoiceId` (`shubh`..`rupali`) to a persisted `voiceProfileId` | **MISMATCH** |
| **`invitation.html` (Script & Schedule)** | Saves to `localStorage` | `PATCH /api/v1/events/[eventId]` | Persist `scriptTemplate` and `languageCode` on the active Event; reconcile placeholder format (`{guest_name}` vs `{{name}}`) and map schedule dropdowns to `callingWindowStart`/`callingWindowEnd`/`maxRetries` | **UNWIRED / MISMATCH** |
| **`test-call.html` ("Call me now")** | `POST /api/test-calls` `{ phone, voice, language, script }` | **No matching backend route** | Either add `POST /api/v1/test-calls` (demo simulation for single phone) on backend **or** orchestrate a single-contact demo campaign via `/api/v1/campaigns` + `/start` | **MISSING IN BE** |
| **`launch.html` ("Start calling")** | `POST /api/campaigns` `{ guests, language, voice, script, schedule }` | `POST /api/v1/campaigns` -> `POST /api/v1/campaigns/[campaignId]/start` | Replace monolithic payload with two-step flow: create campaign using `{ eventId, voiceProfileId, name, ... }`, then call `POST /api/v1/campaigns/:campaignId/start` | **MISMATCH** |
| **Post-Launch Calls / RSVPs / Controls** | None | `GET /api/v1/campaigns/[campaignId]/calls`, `GET /api/v1/rsvps`, `PATCH /api/v1/rsvps/[rsvpId]`, `POST /api/v1/campaigns/[campaignId]/pause\|resume\|cancel` | Add live status view on `event.html` (or dedicated tab/section) showing `CallStatus` separately from `RsvpStatus`, manual RSVP review controls, and campaign pause/resume/cancel | **MISSING IN FE** |

---

## 4. Authentication Compatibility

- **Backend Auth Mechanism (`origin/backend`):**
  - Auth.js v5 (`next-auth@5.0.0-beta.32`) with **Google OAuth** and **PostgreSQL database sessions**.
  - Cookies are `HttpOnly`, `SameSite=Lax` (`Secure` in production), signed with `AUTH_SECRET`.
  - Every `/api/v1/*` route (except `/api/v1/health`, `/api/v1/auth/logout`, and `/api/v1/webhooks/*`) enforces `requireAuth(req)` and scopes all Prisma queries strictly by `actor.userId`.
- **Compatibility Blockers & Required Alignment:**
  1. **Same-Origin Serving Mandatory:** Opening static `.html` files directly via `file://` or a separate static dev server port will fail Auth.js v5 `HttpOnly` cookie transmission and trigger CORS blocks. **Recommended architecture (minimal code change):** Serve `origin/frontend` assets and HTML pages **same-origin** from the Next.js app (e.g., via `public/` + Next.js rewrites in `next.config.ts`) so `fetch('/api/v1/...')` automatically sends Auth.js session cookies without rewriting Aditya's HTML/CSS.
  2. **Add Lightweight Auth Gate in `js/app.js`:** On every app page (`event`, `guests`, `voice`, `invitation`, `test-call`, `launch`), call `GET /api/v1/auth/me` on boot. On `401`, display a clean "Sign in with Google" prompt linking to `/api/auth/signin/google?callbackUrl=/event.html`. Add user email + "Sign out" (`POST /api/v1/auth/logout`) in the sidebar.
  3. **Google OAuth Credentials:** Local testing requires valid `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` configured in Google Cloud Console with callback URL `http://localhost:3000/api/auth/callback/google`.
  4. **Never Pass `userId` from Client:** Frontend must never send `userId` in request bodies; all ownership is derived server-side.

---

## 5. Environment Configuration

Copy `origin/backend/.env.example` to `.env.local` (never commit `.env*` files).

| Variable | Scope | Required for Local Integration | Value / Notes |
| :--- | :--- | :---: | :--- |
| `NODE_ENV` | Server | Yes | `development` |
| `NEXT_PUBLIC_APP_URL` | Client + Server | Yes | `http://localhost:3000` |
| `WORKER_HEALTH_URL` | Server | Optional | `http://localhost:4000/health` |
| `LOG_LEVEL` | Server | Defaulted | `info` |
| `DATABASE_URL` | Server | Yes | `postgresql://postgres:postgres@localhost:5433/bakbak?schema=public` (Docker `bakbak-postgres` maps host port **`5433`** -> container `5432`) |
| `DIRECT_URL` | Server | Yes | `postgresql://postgres:postgres@localhost:5433/bakbak?schema=public` |
| `REDIS_URL` | Server | Yes | `redis://localhost:6379` (Docker `bakbak-redis`) |
| `AUTH_SECRET` | Server | Yes | Random string, minimum 32 characters |
| `AUTH_URL` | Server | Yes | `http://localhost:3000` |
| `AUTH_GOOGLE_ID` | Server | Yes (for OAuth login) | Google Cloud OAuth 2.0 Web Client ID |
| `AUTH_GOOGLE_SECRET` | Server | Yes (for OAuth login) | Google Cloud OAuth 2.0 Web Client Secret |
| `SARVAM_API_KEY` | Server | Yes (schema-required) | `"placeholder"` allowed in demo mode; real key needed for live TTS/STT |
| `SARVAM_BASE_URL` | Server | Defaulted | `https://api.sarvam.ai` |
| `EXOTEL_*` | Server | Optional (demo mode) | Needed only for live telephony & production webhook validation (`EXOTEL_WEBHOOK_SECRET` fails closed in prod) |
| `STORAGE_*` | Server | Optional (demo mode) | S3/R2/Vercel Blob config for recordings/exports |

**Frontend Runtime Config:** Set `window.BAKBAK_API = '/api/v1'` (replacing the current default `'/api'`).

---

## 6. Missing Integrations & Contract Gaps

| # | Gap / Mismatch | Severity | Details & Resolution |
| :-: | :--- | :---: | :--- |
| 1 | **Static Frontend vs. Next.js Hosting** | **P0** | Frontend is static HTML/CSS/JS; backend is Next.js 15. Serve static files same-origin via Next.js (`public/` + rewrites) so Auth.js cookies work with minimal changes to teammate code. |
| 2 | **No Auth UI / Session Guard in Frontend** | **P0** | All `/api/v1/*` routes return `401` without Google OAuth session. Add `/api/v1/auth/me` boot check, Google Sign-In CTA, and Logout action. |
| 3 | **Base Path Mismatch (`/api` vs `/api/v1`)** | **P0** | Update `js/app.js` API base to `/api/v1` and parse standard `{ ok, data, error }` envelope. |
| 4 | **No Event Creation Step in Frontend** | **P0** | Backend requires `eventId` before importing contacts or creating campaigns. Add Event create/select flow on `event.html` wired to `POST /api/v1/events`. |
| 5 | **Missing `POST /api/v1/test-calls` Backend Route** | **P0** | Frontend `test-call.html` calls `POST /api/test-calls`. Decide with Backend Lead: either add `POST /api/v1/test-calls` (demo simulation) or adapt `test-call.html` to a single-contact demo campaign. |
| 6 | **Campaign Launch Payload & Two-Step Start** | **P0** | Frontend sends `{ guests, language, voice, script, schedule }` to `POST /api/campaigns`. Replace with relational `POST /api/v1/campaigns` (`{ eventId, voiceProfileId, name, ... }`) followed by `POST /api/v1/campaigns/:campaignId/start`. |
| 7 | **Voice Catalog ID Resolution** | **P1** | Frontend uses 37 raw voice slugs (`shubh`..`rupali`). Seed `SYSTEM` VoiceProfiles in Postgres (or upsert via `POST /api/v1/voices`) so frontend receives a valid `voiceProfileId`. |
| 8 | **Language & Script Token Format Mismatch** | **P1** | Map `Hindi/English/Marathi` <-> `hi-IN/en-IN/mr-IN`, and standardize `{guest_name}` vs `{{name}}` placeholders before launching campaigns. |
| 9 | **Missing Post-Launch Calls & RSVP Review UI** | **P1** | Backend already implements `/api/v1/calls`, `/api/v1/rsvps` (`PATCH` manual review), `/api/v1/dashboard/summary`, and campaign `pause/resume/cancel`. Wire these into `event.html` after launch. |
| 10 | **UTF-8 Encoding Check on `js/app.js`** | **P2** | Ensure `js/app.js` and HTML files preserve clean UTF-8 encoding (`<meta charset="UTF-8">`) for Hindi default script, em-dashes, and checkmarks. |
| 11 | **Deferred External Integrations (Out of Scope for Demo)** | **Info** | Live Exotel calling, live Sarvam TTS/STT audio generation, English/Marathi voice clips, XLSX import, and async CSV export jobs are intentionally deferred (`DEMO_SIMULATION` mode active). |

---

## 7. Feature-Wise Ownership

| Area / Feature | Owner | Responsibilities |
| :--- | :--- | :--- |
| **Core Backend, Prisma/Docker Infra, Auth.js v5, Webhooks, Workers, `POST /api/v1/test-calls` decision** | **Backend Lead** | Maintain frozen `/api/v1/*` contracts, assist with Google OAuth / `SYSTEM` voice seeding, approve any minor backend gap fixes (`test-calls`). |
| **Static UI Design System, HTML/CSS Layout, Voice Sample Assets (`assets/voices/*.mp4`)** | **Aditya** | UI/UX polish, responsive fixes, Hindi/English/Marathi voice clips, design consistency across any newly added Auth/RSVP panels. |
| **Integration Plan, Same-Origin Wiring (`js/app.js` -> `/api/v1/*`), API Client Layer, E2E & Security QA** | **Prashant** | Own `docs/integration/FRONTEND_BACKEND_INTEGRATION_PLAN.md`, wire all 7 screens to live backend APIs without rewriting core teammate code, execute integration & IDOR test suite. |

---

## 8. Integration Test Cases

| ID | Flow | Precondition & Steps | Expected Result |
| :--- | :--- | :--- | :--- |
| `IT-01` | **Health & Infra Readiness** | Start Docker (`docker compose up -d`), run `npx prisma migrate deploy`, call `GET /api/v1/health` | `200 OK` with `{ postgres: "ok", redis: "ok" }` |
| `IT-02` | **Auth Guard & Google OAuth** | Open `/event.html` logged out -> click Sign in with Google -> reload -> click Sign out | Logged out shows Sign-In gate (`401` from `/api/v1/auth/me`); after OAuth, session persists across reload; logout revokes session & clears cookie |
| `IT-03` | **Cross-Tenant IDOR Security** | Sign in as User B and request `GET/PATCH/DELETE` on User A's `eventId`, `contactId`, `campaignId`, or `rsvpId` | Backend returns `403 FORBIDDEN` or `404 NOT_FOUND`; zero cross-user data exposed |
| `IT-04` | **Event Creation & Overview** | Create an event on `event.html` -> reload page | `POST /api/v1/events` returns `201`; event persists in PostgreSQL and loads via `GET /api/v1/events` + `/api/v1/dashboard/summary` |
| `IT-05` | **Guest CSV Import & Dedup** | Upload CSV on `guests.html` containing valid 10-digit Indian numbers, `+91` numbers, duplicates, and malformed rows | `POST /api/v1/contacts/import` normalizes to E.164, persists valid contacts, and UI displays exact `importedCount`, `duplicateCount`, `errorCount`, and row errors |
| `IT-06` | **Voice Selection & Preview** | Select language + voice on `voice.html`, click Play, click Continue | Local `.mp4` sample plays; voice resolves to valid `voiceProfileId` via `/api/v1/voices` and persists |
| `IT-07` | **Invitation Script Persistence** | Edit script with placeholders & schedule on `invitation.html` -> save & reload | `PATCH /api/v1/events/[eventId]` persists `scriptTemplate` and mapped BCP-47 `languageCode` |
| `IT-08` | **Test Call Flow** | Enter valid `+91` phone on `test-call.html` -> click "Call me now" -> tick 4 checks | Configured test-call endpoint returns `200`/`201` (no error banner); all 4 checks unlock `launch.html` |
| `IT-09` | **Campaign Launch (`DEMO_SIMULATION`)** | Confirm checkbox on `launch.html` -> click "Start calling" | `POST /api/v1/campaigns` (`201`) -> `POST /api/v1/campaigns/:id/start` (`200`, `mode: "DEMO_SIMULATION"`, `jobsCreated <= 5`); redirects to live status |
| `IT-10` | **Call Logs, Campaign Controls & RSVP Review** | View calls/RSVPs after launch -> pause/resume campaign -> manually update a `PENDING` RSVP to `CONFIRMED` | `CallStatus` and `RsvpStatus` display separately; `PATCH /api/v1/rsvps/:id` updates status & `dashboard/summary` reflects updated counts |

---

## 9. Completion Criteria

Integration is **Complete** when all items below pass:
- [ ] Integration plan (`docs/integration/FRONTEND_BACKEND_INTEGRATION_PLAN.md`) is reviewed and approved by Engineering Lead & teammates (especially the same-origin serving approach and `POST /api/v1/test-calls` decision).
- [ ] Local Docker Compose (`bakbak-postgres` on port `5433` + `bakbak-redis` on `6379`) runs cleanly and `GET /api/v1/health` returns `200 OK`.
- [ ] Static frontend is served same-origin with Next.js backend without altering core backend modules or Aditya's UI design system.
- [ ] Auth.js v5 Google OAuth login, session persistence (`/api/v1/auth/me`), logout (`/api/v1/auth/logout`), and `401` redirects work end-to-end.
- [ ] All wizard steps (`event` -> `guests` -> `voice` -> `invitation` -> `test-call` -> `launch`) and post-launch RSVP/dashboard summary are wired to live `/api/v1/*` endpoints with zero silent mock fallbacks.
- [ ] All Integration Test Cases (`IT-01` through `IT-10`) pass.
- [ ] Repository quality gates pass with zero errors: `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`.