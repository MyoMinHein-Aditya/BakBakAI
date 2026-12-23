# BakBak.ai — Test & Verification Report

- **Branch:** `feat/integration` (from `origin/feat/integration` `af85880`)
- **Date:** 2026-12-23

## Command Results
| Check | Command | Exit Code | Status | Details |
| :--- | :--- | :---: | :---: | :--- |
| Prisma Schema | `npx prisma validate` | `0` | **Verified** | Valid schema |
| TypeScript | `npx tsc --noEmit` | `0` | **Verified** | 0 errors (after fixing `bolna.adapter.ts` & `webhooks/bolna/route.ts`) |
| ESLint | `npm run lint` | `0` | **Verified** | `✔ No ESLint warnings or errors` |
| Unit / Live Redis Tests | `npm test` (`vitest run`) | `0` | **Verified** | **12 test files passed, 108 tests passed** (includes `tests/voice-providers.test.ts` `9/9`, `tests/queue-live.test.ts` `5/5`) |
| Production Build | `npm run build` (`next build`) | `0` | **Verified** | `17/17` static/dynamic routes compiled (includes `/api/v1/webhooks/bolna`), zero webpack warnings |

## Provider & Infrastructure Test Classification
- **Mock-Tested:** `VOICE_PROVIDER=bolna` (`POST /call` payload mapping, `user_data` interpolation, webhook normalization, auth fail-closed, voice-pack & model validation), `VOICE_PROVIDER=sarvam` (honest fail-closed error), `getDashboardSummary(actor, eventId)`.
- **Verified Live:** Redis (`localhost:6379` TCP reachable + `tests/queue-live.test.ts` `5/5`).
- **Pending Credentials / Local Env:**
  - Live **PostgreSQL** (`localhost:5433`) unreachable during this run (Docker Desktop stopped).
  - Live **Bolna** call test pending `.env.local` credentials (`BOLNA_API_KEY`, `BOLNA_AGENT_ID`, `BOLNA_TELEPHONY_ENABLED=true`).
  - Live **Sarvam** telephony pending credentials & official outbound telephony documentation.
