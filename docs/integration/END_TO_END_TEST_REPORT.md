# BakBak.ai — End-to-End Test Report

**Date:** 2026-12-23

## Automated Verification
| Command / Suite | Result |
|---|---|
| `node --check public/js/app.js` | PASS (exit 0) |
| `npx prisma migrate deploy` (`localhost:5433`) | PASS (applied `add_user_password_hash` + `add_event_agents`) |
| `npx prisma generate` | PASS (v7.10.1) |
| `npx prisma validate` | PASS |
| `npx tsc --noEmit` | PASS (exit 0) |
| `npm run lint` | PASS (0 warnings, 0 errors) |
| `tests/event-agents.test.ts` | PASS (5/5) |
| `tests/voice-providers.test.ts` | PASS (9/9) |
| `tests/events-contacts.test.ts` | PASS (6/6) |
| `tests/queue-live.test.ts` | PASS (5/5) |
| `tests/password-auth.test.ts` | PASS (4/4) |
| All other suites (`auth-foundation`, `auth-js-security`, `voices-campaigns`, `logger-redaction`, `p2-remediation`, `api-contract`, `foundation`, `calls-rsvps-dashboard`, `queue-foundation`) | PASS (86/86) |

**Total:** 14/14 test files, **115/115 tests passing**.

## Not Verified Against Live External Services
- Live Bolna `POST /v2/agent` and `POST /call` against production Bolna servers were **not** executed (no paid credits consumed; `BOLNA_FROM_NUMBER`, `BOLNA_WEBHOOK_SECRET`, and `BOLNA_VOICE_*` are empty in `.env.local`).
- Live Sarvam direct telephony remains unverified and intentionally fails closed.
