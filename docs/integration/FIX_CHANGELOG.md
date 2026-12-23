# BakBak.ai — Fix Changelog

| Issue | Change | Files |
|---|---|---|
| INT-01 | Diagnosed `.next/` corruption caused by running `next build` while `next dev` was active; cleanly restarting stack via `end.ps1`/`start.ps1` | Runtime |
| INT-02 | Applied `20261223084500_add_user_password_hash` and `20261223091500_add_event_agents` to Docker PostgreSQL (`localhost:5433`) | `prisma/schema.prisma`, `prisma/migrations/20261223091500_add_event_agents/migration.sql` |
| INT-03 | Implemented `EventAgent` 1:1 mapping, Bolna v2 `createAgent`/`updateAgent`, `event-agents` service (lazy Prisma import, sanitized public status), and `POST /api/v1/events/[eventId]/agent/provision` | `src/modules/voice-providers/{voice-providers.types,provider-config,bolna.adapter,demo.voice-provider}.ts`, `src/modules/event-agents/*`, `src/app/api/v1/events/{route,[eventId]/route,[eventId]/agent/provision/route}.ts` |
| INT-05 | Added `Transcript` upsert + conservative RSVP extraction in Bolna webhook (never auto-confirming answered calls) | `src/app/api/v1/webhooks/bolna/route.ts` |
| INT-06 | Added `GET /api/v1/voice-packs` (5 logical packs, zero provider leaks) and replaced hardcoded Sarvam dropdown in `voice.html` | `src/app/api/v1/voice-packs/route.ts`, `public/js/app.js` |
| INT-07 | Scoped `GET /api/v1/dashboard/summary` by `?eventId=`, added multi-event switcher, `+ New event` button, and non-technical assistant status/retry control | `public/js/app.js` |
| Tests | Added `tests/event-agents.test.ts`, updated `tests/voice-providers.test.ts`, added `eventAgent` mock to `tests/events-contacts.test.ts` | `tests/*.test.ts` |
