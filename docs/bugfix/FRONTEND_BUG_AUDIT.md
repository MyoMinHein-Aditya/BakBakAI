# Frontend Navigation & UI Bug Audit

Date: 2026-12-23
Owner: Agent 6 — Navigation & Dashboard Frontend Engineer

## Scope
Audited customer-facing navigation, authentication redirects, and workspace entry points across:
- `public/index.html`
- `public/login.html`
- `public/dashboard.html` (new)
- Workspace pages (`public/event.html`, `public/guests.html`, `public/voice.html`, `public/invitation.html`, `public/test-call.html`, `public/launch.html`)

## Findings & Fixes

| # | Area | Finding | Fix / Status |
|---|------|---------|--------------|
| 1 | `public/login.html` | Default post-login `callbackUrl` pointed directly to `/event.html`, bypassing a central customer overview. | Updated `sanitizeCallbackUrl()` default and fallback returns to `/dashboard.html`. |
| 2 | `public/index.html` | Header always rendered **Sign in** pointing to `/login.html?callbackUrl=/event.html` even when a user already had an active session, and hero CTA went straight to `event.html`. | Updated default auth/CTA links to `/login.html?callbackUrl=/dashboard.html`. Added a lightweight `GET /api/v1/auth/me` check so authenticated users see **Dashboard** (`/dashboard.html`) in the header and the hero CTA routes to `/dashboard.html`. |
| 3 | `public/dashboard.html` | No authenticated dashboard existed to view aggregate RSVP counts or manage multiple events. | Created `public/dashboard.html` using `css/app.css`, `css/ui.css`, `js/ui.js`, Crimson Pro + Inter + `#721C2A` tokens, sticky sidebar (`Dashboard`, `Events`, user info, explicit `Sign out`), 6 real-data RSVP summary cards, responsive **Events Overview** table with **Open Event** / **Delete** actions, empty state, and `+ New event` creation via `window.BakBakUI.promptModal()`. |
| 4 | Dialogs & notifications | Browser-native `prompt()` / `confirm()` degrade UX and break brand styling. | All dashboard create/delete flows use `window.BakBakUI.promptModal()`, `window.BakBakUI.confirmModal()`, and `window.BakBakUI.notify`. Zero native `window.prompt()` / `window.confirm()` calls. |
| 5 | Auth guarding | Unauthenticated visits to `/dashboard.html` should redirect cleanly back to login with a return URL. | On load, `/dashboard.html` calls `GET /api/v1/auth/me`; a `401` redirects to `/login.html?callbackUrl=%2Fdashboard.html`. |

## Cross-File Integration Notes
- `public/dashboard.html` depends on:
  - `GET /api/v1/dashboard/overview` (returning aggregate RSVP counts + per-event summary rows from PostgreSQL)
  - `public/css/ui.css` and `public/js/ui.js` (exposing `window.BakBakUI.confirmModal`, `window.BakBakUI.promptModal`, and `window.BakBakUI.notify`)
- `public/js/app.js` and `public/css/app.css` were intentionally **not** modified by Agent 6. Note that the shared sidebar inside `public/js/app.js` currently links to `index.html` ("Home") and `event.html` ("Events"); adding a `Dashboard` link there should be handled by the agent owning `public/js/app.js`.
- `public/dashboard.html` uses zero mock numbers: on loading it displays skeleton placeholders, and on error it shows an error banner with a **Retry** button.

## Verification Checklist
- [ ] Unauthenticated user opening `/dashboard.html` redirects to `/login.html?callbackUrl=%2Fdashboard.html`.
- [ ] Signing in from `/login.html` without a `callbackUrl` navigates to `/dashboard.html`.
- [ ] Signed-in user visiting `/index.html` sees **Dashboard** in the top navigation bar instead of **Sign in**.
- [ ] Clicking **+ New event** or **Create New Event** opens `window.BakBakUI.promptModal()`, calls `POST /api/v1/events`, notifies success, and opens `event.html?eventId=<newId>`.
- [ ] Clicking **Delete** opens `window.BakBakUI.confirmModal()`, calls `DELETE /api/v1/events/<id>`, notifies success, and refreshes the overview.
- [ ] Layout verified on desktop, tablet (`<=1199px`), and mobile (`<=767px`, `<=479px`).
