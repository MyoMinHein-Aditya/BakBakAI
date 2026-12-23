# BakBak.ai — Frontend Audit Report

- **Audited Source:** `feat/integration` (`af85880`) — `src/app/page.tsx`, `public/index.html`, `public/*.html`, `public/js/app.js`, `public/css/app.css`
- **Architecture:** Static HTML/CSS/Vanilla JS hosted same-origin under `public/` via Next.js 15 (`/` redirects to `/index.html`).

## Screen-by-Screen Findings
| Screen | Status | Key Findings |
| :--- | :--- | :--- |
| `index.html` (Landing) | **Implemented** | Clean landing page with Sign-in link (`/api/auth/signin?callbackUrl=/event.html`). Contains static marketing sample counters. |
| `event.html` (Dashboard / Overview) | **Implemented (with gaps)** | Edits active event name and displays `/api/v1/dashboard/summary` + `/api/v1/rsvps`. **Gap:** No multi-event switcher / "Create New Event" flow; summary is not yet passing `?eventId=<id>`. Falls back to `localStorage` on summary fetch failure. |
| `guests.html` (CSV Import) | **Implemented** | Wired to `POST /api/v1/contacts/import`. Displays valid/invalid/duplicate counts. **Gap:** Does not display row-level `errors[]` details returned by backend. |
| `voice.html` (Voice Selection) | **Misaligned with final product reqs** | Exposes `"Sarvam voice"` / `"Sarvam Bulbul v3"` / 37 hardcoded voice slugs to customers instead of the **5 logical voice packs** (`adult_male`, `adult_female`, `child_male`, `child_female`, `custom`) + LLM selection. |
| `invitation.html` (Prompt & Schedule) | **Implemented (with mismatch)** | Persists `scriptTemplate` and `languageCode`. Uses single-brace `{guest_name}` chips (now supported by backend `interpolateScriptTemplate()` alongside `{{customer_name}}`). Schedule dropdown values are stored in `localStorage` only. |
| `test-call.html` (Test Call) | **Implemented (workaround)** | Creates a `Host Test Call` contact and launches a 1-guest campaign inside the active event (pollutes guest/RSVP list). Needs dedicated `POST /api/v1/test-calls`. |
| `launch.html` (Campaign Launch) | **Implemented** | Two-step `POST /api/v1/campaigns` -> `POST /api/v1/campaigns/:id/start` (`DEMO_SIMULATION`). |
| Auth Boot Guard (`js/app.js:742-757`) | **Partial** | Redirects on `401`, but still mounts pages on non-401 errors (`500`/`503`). |
