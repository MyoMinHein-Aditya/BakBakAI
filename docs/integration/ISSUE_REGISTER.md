# BakBak.ai — Integration Issue Register

| ID | Severity | Module | Root Cause | Fix | Status |
|---|---|---|---|---|---|
| INT-01 | CRITICAL | Runtime / Build | `next build` run while `next dev` active corrupted `.next/server/chunks/vendor-chunks/next.js` (HTTP 500) | Restart dev server cleanly via `end.ps1` / `start.ps1` | Open (Fix in Phase 6) |
| INT-02 | CRITICAL | Database | Migration `20261223084500_add_user_password_hash` not applied on `:5433` | Apply migration + new `event_agents` migration | Open |
| INT-03 | CRITICAL | Event Agents | No `EventAgent` table, no `createAgent`/`updateAgent` on `VoiceProvider`, no auto-provisioning per event | Add `EventAgent` model, Bolna v2 agent API, `event-agents` service, retry endpoint | Open |
| INT-04 | CRITICAL | Calling Engine | `calls.service.ts` hardcodes `createDemoTelephonyAdapter()` and ignores active `VOICE_PROVIDER` | Support provider-based dispatch using event's provisioned agent ID | Open |
| INT-05 | HIGH | Webhooks / RSVP | `POST /api/v1/webhooks/bolna` doesn't persist `Transcript` or extract `Rsvp` status | Add transcript persistence & conservative RSVP extraction | Open |
| INT-06 | HIGH | Frontend / Voice | `voice.html` exposes `"Sarvam Bulbul v3"` and 37 hardcoded voice slugs | Replace with 5 logical voice packs from `GET /api/v1/voice-packs` | Open |
| INT-07 | HIGH | Frontend / Events | `event.html` calls `/dashboard/summary` without `?eventId=`, no event switcher/create button | Add `?eventId=` scoping + clean multi-event switcher & create event UI | Open |
| INT-08 | MEDIUM | Config | `env.ts` rejected empty optional strings causing HTTP 500 on `/api/auth/signin` | Fixed via `optionalString` preprocess | Fixed (needs restart) |
| INT-09 | MEDIUM | Worker | `src/workers/index.ts` runs placeholder stub only | Documented; keep safe BullMQ enqueue + DB fallback | Partial |
