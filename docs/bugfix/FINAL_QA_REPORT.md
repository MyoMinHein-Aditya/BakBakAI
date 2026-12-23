# Final QA & Integration Report — BakBak.ai

**Date:** 2026-12-23
**Role:** Agent 7 — Independent QA & Integration Engineer
**Scope:** Read-only verification across syntax, static checks, automated tests, live dev server probes, `public/js/app.js` audit, and error logs. (`npm run build` intentionally skipped while `next dev` is running on port 3000.)

## Summary

| Check | Result | Exit Code / Status | Details |
| --- | --- | --- | --- |
| `node --check public/js/app.js` | PASS | `0` | Valid JS syntax |
| `node --check public/js/ui.js` | PASS | `0` | Valid JS syntax |
| Native dialog scan (`public/`) | PASS | `0` | 0 matches for `alert(`, `confirm(`, `prompt(`, `window.alert`, `window.confirm`, `window.prompt` |
| `npx tsc --noEmit` | PASS | `0` | No TypeScript errors |
| `npm run lint` | PASS | `0` | `No ESLint warnings or errors` (`next lint` deprecation notice only) |
| `npm test` (`vitest run`) | **FAIL** | `1` | 14/15 test files passed; **124/125 tests passed, 1 failed** |
| Live HTTP probes (`http://127.0.0.1:3000`) | PASS | All expected | Health `200`, Overview `401`, static HTML `200` |
| `public/js/app.js` behavioral checks | PASS | Verified | All 4 target checks confirmed |
| `.bakbak-dev/web.err.log` 500 check | PASS | `0` matches | Log file exists and is empty (0 lines) |

## Detailed Verification

### 1. JavaScript Syntax Checks
- `node --check public/js/app.js` -> exit `0`
- `node --check public/js/ui.js` -> exit `0`

### 2. Native Dialog Scan in `public/`
- Scanned all files under `public/` with regex `\b(window\.)?(alert|confirm|prompt)\s*\(`.
- Result: **0 matches**.

### 3. TypeScript & ESLint
- `npx tsc --noEmit` -> exit `0` (0 errors)
- `npm run lint` -> exit `0` (`✔ No ESLint warnings or errors`)
  - Note: Next.js printed its standard deprecation notice that `next lint` will be removed in Next.js 16.

### 4. Automated Test Suite (`npm test`)
- Command: `vitest run`
- Exit code: **`1`**
- Duration: `17.23s`
- Test files: **14 passed, 1 failed (15 total)**
- Tests: **124 passed, 1 failed (125 total)**
- Passed suites (14):
  - `tests/dashboard-overview.test.ts` (6)
  - `tests/auth-foundation.test.ts` (18)
  - `tests/auth-js-security.test.ts` (24)
  - `tests/voices-campaigns.test.ts` (6)
  - `tests/events-contacts.test.ts` (6)
  - `tests/event-agents.test.ts` (7)
  - `tests/logger-redaction.test.ts` (4)
  - `tests/p2-remediation.test.ts` (9)
  - `tests/api-contract.test.ts` (11)
  - `tests/foundation.test.ts` (3)
  - `tests/queue-live.test.ts` (5)
  - `tests/password-auth.test.ts` (4)
  - `tests/calls-rsvps-dashboard.test.ts` (6)
  - `tests/queue-foundation.test.ts` (7)
- Failed test (1):
  - `tests/voice-providers.test.ts` -> `Voice Provider Architecture & Interpolation > switches to Bolna adapter and sends personalized POST /call payload` (line 120)
  - `AssertionError: expected 'shubh' to be 'voice-m-1' // Object.is equality`

### 5. Live HTTP Probes (`http://127.0.0.1:3000`)
| Endpoint | Expected | Actual |
| --- | --- | --- |
| `GET /api/v1/health` | `200` | `200` (`136` bytes) |
| `GET /api/v1/dashboard/overview` | `401` (unauthenticated) | `401` |
| `GET /dashboard.html` | `200` | `200` (`25383` bytes) |
| `GET /login.html` | `200` | `200` (`16392` bytes) |
| `GET /index.html` | `200` | `200` (`9482` bytes) |

### 6. `public/js/app.js` Audit
- **No `voiceProfileId` check in `initTest` / `initLaunch`:** Confirmed. `voiceProfileId` does not appear anywhere in `public/js/app.js`. Both `initTest()` (line 625) and `initLaunch()` (line 718) resolve `(ev.agent && ev.agent.voicePack) || s.voicePack` instead (`initTest` defaults to `'female_1'`).
- **Clears `localStorage` on sign-out:** Confirmed. `#btn-logout` handler (lines 161–168) calls `POST /auth/logout` and runs `localStorage.removeItem(KEY)` before redirecting to `/index.html`.
- **Sidebar logo & Home link to `dashboard.html`:** Confirmed. Logo anchor (line 142) and `Home` nav link (line 144) both use `href="dashboard.html"`.
- **Uses `promptModal`:** Confirmed. `#ev-new` handler (lines 832–840) uses `window.BakBakUI.promptModal(...)` instead of native `prompt()`.

### 7. Dev Server Error Log
- `.bakbak-dev/web.err.log`: `0` lines, `0` HTTP 500 or unhandled error matches.

## Remaining Limitations & Notes
1. **1 failing unit test (`tests/voice-providers.test.ts:120`):** The Bolna adapter test expects `parsedBody.agent_data.voice_id` to equal `'voice-m-1'`, but receives `'shubh'`. Needs review by the voice provider owner before green CI.
2. **Production build not run:** `npm run build` was intentionally skipped to avoid corrupting `.next/` while `next dev` is running on port 3000.
3. **Unauthenticated HTTP probes only:** Authenticated end-to-end browser flows (login, event creation modal, test call, launch, sign-out) were verified via unit tests and static code inspection rather than live browser session automation.
4. **`next lint` deprecation:** Informational warning only; migration to ESLint CLI will be needed before upgrading to Next.js 16.
