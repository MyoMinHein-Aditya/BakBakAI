# Authentication & Session Investigation Report

**Agent:** Agent 1 — Authentication & Session Engineer  
**Date:** 2026-12-23  
**Scope:** Read-only audit of Auth.js v5 configuration, session provider, guards, password/token helpers, v1 auth API routes, API route authorization coverage, and frontend sidebar/boot auth flows.  
**Status:** Audit complete — no source files modified.

---

## Executive Summary

1. **Why Home/logo appeared to log the user out (UX illusion, NOT a real logout):** Clicking the logo or **Home** link in the sidebar (`public/js/app.js:140,142`) simply navigates to `index.html`. It does **not** call `POST /api/v1/auth/logout`. However, `public/index.html` is a purely static landing page that never loads `app.js`, never checks `/api/v1/auth/me`, and unconditionally renders **"Sign in"** (`public/index.html:91`). Signed-in users therefore think they were logged out even though their session cookie and database row remain intact.
2. **Unified session store & cookie name:** Auth.js v5 (`PrismaAdapter(prisma)` with `strategy: "database"`), `POST /api/v1/auth/login`, and `POST /api/v1/auth/register` all write to the exact same PostgreSQL `sessions` table (`prisma/schema.prisma:156-168`, `session_token` column) and use the exact same cookie name (`__Secure-authjs.session-token` in production, `authjs.session-token` otherwise).
3. **Cookie flags are consistent** (`HttpOnly`, `SameSite=Lax`, `Path=/`, `Secure` in production, `Max-Age=2592000` / 30 days) across Google OAuth, login, register, and logout clearing.
4. **Route protection coverage is 100%:** Every HTTP handler (`GET`, `POST`, `PATCH`, `DELETE`) across all non-public, non-webhook `/api/v1/*` routes calls `await requireAuth(request)`.
5. **Logout works correctly** (deletes DB row and expires all 4 known session cookie names), with minor edge-case hardening opportunities noted below.

---

## Detailed Findings

### 1. Home / Logo Click Appearing to Log Users Out

- **Files inspected:** `public/js/app.js:139-166`, `public/index.html:86-102`, `public/login.html:295-504`
- **Root cause:**
  - `public/js/app.js:140` — Logo links to `<a href="index.html" aria-label="BakBak.ai home">`.
  - `public/js/app.js:142` — Sidebar nav links to `<a href="index.html">Home</a>`.
  - `public/js/app.js:157-164` — `POST /api/v1/auth/logout` is bound **only** to the `#btn-logout` ("Sign out") button click handler. There is no accidental logout call anywhere in `app.js`.
  - `public/index.html` does **not** include `js/app.js` and performs no `/api/v1/auth/me` check. Line `91` unconditionally renders:
    ```html
    <a href="/login.html?callbackUrl=/event.html">Sign in</a>
    ```
  - `public/login.html` also performs no session check on load, so clicking **Sign in** while already authenticated presents the login form again instead of redirecting to `callbackUrl` (`/event.html`).
- **Effect:** The user's session cookie and PostgreSQL `sessions` row are **not** invalidated when clicking Home/logo, but the UI presents an unauthenticated landing page (and login page), making it look as if the session was lost.

### 2. Shared PostgreSQL `sessions` Table & Cookie Name

- **Schema:** `prisma/schema.prisma:156-168` defines `model Session` mapped to `@@map("sessions")` with unique `sessionToken String @unique @map("session_token")`, `userId`, and `expires`.
- **Auth.js v5 / Google OAuth (`src/modules/auth/auth.config.ts:36-57`):**
  - Uses `adapter: PrismaAdapter(prisma)` and `session: { strategy: "database", maxAge: 2592000, updateAge: 86400 }`.
  - Cookie name: `isProduction ? "__Secure-authjs.session-token" : "authjs.session-token"`.
- **Email/Password Login (`src/app/api/v1/auth/login/route.ts:40-69`):**
  - Creates a row via `prisma.session.create(...)` with `generateSessionToken()` (`crypto.randomBytes(32).toString("hex")`, `src/modules/auth/password.ts:51-53`).
  - Sets cookie using `getSessionCookieName()` (`src/modules/auth/password.ts:57-61`), which returns `"__Secure-authjs.session-token"` when `NODE_ENV === "production"`, else `"authjs.session-token"`.
- **Email/Password Register (`src/app/api/v1/auth/register/route.ts:35-77`):**
  - Creates the `User` and nested `sessions.create` row atomically via `prisma.user.create(...)`.
  - Sets cookie using `getSessionCookieName()`.
- **Session Validation (`src/modules/auth/authjs.provider.ts:7-12, 30-152`):**
  - Registered automatically as the active `AuthProvider` on module import in `src/modules/auth/index.ts:15-17`.
  - `extractSessionToken(request)` checks `SESSION_COOKIE_NAMES` in priority order:
    1. `__Secure-authjs.session-token`
    2. `authjs.session-token`
    3. `__Secure-next-auth.session-token`
    4. `next-auth.session-token`
  - `AuthJsAuthProvider.authenticateRequest(request)` queries `prisma.session.findUnique({ where: { sessionToken } })` and fails closed on missing token, missing session/user, expired session (`expires <= now`), or soft-deleted user (`deletedAt !== null`).
- **Conclusion:** Auth.js v5, Google OAuth, email/password login, and registration share the exact same PostgreSQL `sessions` table and session cookie names.

### 3. Cookie Flag Consistency Matrix

| Flow | File & Lines | Cookie Name | `httpOnly` | `sameSite` | `path` | `secure` | `maxAge` | `expires` |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| Auth.js / Google OAuth | `src/modules/auth/auth.config.ts:45-56` | `(__Secure-)authjs.session-token` | `true` | `"lax"` | `"/"` | `env.NODE_ENV === "production"` | `2592000` (30d) | Managed by Auth.js |
| Email/Password Login | `src/app/api/v1/auth/login/route.ts:51,62-69` | `getSessionCookieName()` | `true` | `"lax"` | `"/"` | `process.env.NODE_ENV === "production"` | `2592000` (30d) | `Date.now() + 30d` |
| Email/Password Register | `src/app/api/v1/auth/register/route.ts:59,70-77` | `getSessionCookieName()` | `true` | `"lax"` | `"/"` | `process.env.NODE_ENV === "production"` | `2592000` (30d) | `Date.now() + 30d` |
| Logout (cookie clear) | `src/app/api/v1/auth/logout/route.ts:16-25` | All 4 `SESSION_COOKIE_NAMES` | `true` | `"lax"` | `"/"` | `cookieName.startsWith("__Secure-")` | `0` | `new Date(0)` |

- **Minor note:** `auth.config.ts` reads `env.NODE_ENV` via `getServerEnv()`, whereas `login/route.ts`, `register/route.ts`, and `password.ts` read `process.env.NODE_ENV` directly. These match in normal execution, so this is a minor consistency cleanup only.
- **Note on `auth.guard.ts`:** `src/modules/auth/auth.guard.ts:42-62` correctly implements fail-closed `getOptionalAuth` and `requireAuth` (throwing `UnauthorizedError` and populating request context with `actor.userId`).

### 4. API Route `requireAuth(request)` Audit

Every exported HTTP handler under `src/app/api/` was verified:

| Route | Handlers | `await requireAuth(` | Status |
| --- | --- | --- | --- |
| `src/app/api/auth/[...nextauth]/route.ts` | GET, POST | 0 | Expected (Auth.js handler) |
| `src/app/api/v1/auth/login/route.ts` | POST | 0 | Expected (public) |
| `src/app/api/v1/auth/register/route.ts` | POST | 0 | Expected (public) |
| `src/app/api/v1/auth/logout/route.ts` | POST | 0 | Expected (idempotent session revoke) |
| `src/app/api/v1/auth/me/route.ts` | GET | 1 | Protected |
| `src/app/api/v1/calls/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/calls/[callId]/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/campaigns/route.ts` | 2 | 2 | Protected |
| `src/app/api/v1/campaigns/[campaignId]/route.ts` | 2 | 2 | Protected |
| `src/app/api/v1/campaigns/[campaignId]/calls/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/campaigns/[campaignId]/cancel/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/campaigns/[campaignId]/pause/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/campaigns/[campaignId]/resume/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/campaigns/[campaignId]/start/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/contacts/route.ts` | 2 | 2 | Protected |
| `src/app/api/v1/contacts/import/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/contacts/[contactId]/route.ts` | 3 | 3 | Protected |
| `src/app/api/v1/dashboard/summary/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/events/route.ts` | 2 | 2 | Protected |
| `src/app/api/v1/events/[eventId]/route.ts` | 3 | 3 | Protected |
| `src/app/api/v1/events/[eventId]/agent/provision/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/health/route.ts` | 1 | 0 | Expected (public health check) |
| `src/app/api/v1/rsvps/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/rsvps/[rsvpId]/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/voice-packs/route.ts` | 1 | 1 | Protected |
| `src/app/api/v1/voices/route.ts` | 2 | 2 | Protected |
| `src/app/api/v1/voices/[voiceId]/route.ts` | 3 | 3 | Protected |
| `src/app/api/v1/webhooks/bolna/route.ts` | 1 | 0 | Expected (external webhook) |
| `src/app/api/v1/webhooks/exotel/status/route.ts` | 1 | 0 | Expected (external webhook) |

No protected API route is missing `requireAuth(request)`.

### 5. `POST /api/v1/auth/logout` Review

- **File:** `src/app/api/v1/auth/logout/route.ts:8-28`
- **Behavior:** Calls `extractSessionToken(request)`, deletes the matching PostgreSQL row via `revokeSessionByToken(token)` (`prisma.session.deleteMany`), and clears all 4 `SESSION_COOKIE_NAMES` with matching `httpOnly`, `sameSite`, `path`, `secure`, `maxAge: 0`, and `expires: new Date(0)`.
- **Bugs found:** None blocking.
- **Minor edge cases:**
  1. If a browser somehow holds two session cookies simultaneously (e.g., both `__Secure-authjs.session-token` and `authjs.session-token` after switching `NODE_ENV` on localhost), `extractSessionToken` only returns the first one, so only that single DB row is deleted while all 4 cookies are cleared in the browser.
  2. In `public/js/app.js:159-163`, signing out does not clear `localStorage.removeItem('bakbak.state.v1')`, leaving cached `eventId`/`eventTitle`/UI step state in the browser until overwritten or invalidated by a 404.

---

## Recommendations

1. **Frontend — Auth-aware landing header (`public/index.html`):** On load, perform a lightweight `fetch('/api/v1/auth/me', { credentials: 'include' })`. If `200 OK`, replace the **Sign in** link with a **Go to Events** link (and optionally the user's name/email). This eliminates the illusion that clicking Home/logo logged the user out.
2. **Frontend — Redirect already-authenticated users from `public/login.html`:** On load, check `/api/v1/auth/me`; if `200 OK`, redirect to `callbackUrl` (`/event.html`).
3. **Frontend — Clear local UI state on logout (`public/js/app.js:159-163`):** Call `localStorage.removeItem(KEY)` before redirecting to `/index.html` so a subsequent user signing in on the same browser does not see stale event metadata.
4. **Backend (optional polish) — Extract all present session tokens on logout:** Consider adding an `extractAllSessionTokens(request)` helper so `POST /api/v1/auth/logout` revokes every matching cookie's DB row if more than one cookie name is present.
5. **Backend (optional polish) — Unify `isProduction` check:** Have `password.ts`, `login/route.ts`, and `register/route.ts` use `getServerEnv().NODE_ENV === "production"` to match `auth.config.ts`.
