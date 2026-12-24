# BakBak.ai — Backend Module Ownership

| Agent | Role | Owned Modules & Files | Shared-File Rules |
|---|---|---|---|
| **Agent 1** (`sprint-architect`) | Principal Backend Architect | `docs/backend/*` (read-only on `src/` and `prisma/`) | Resolves contract mismatches; does not edit module code. |
| **Agent 2** (`sprint-database`) | Database & Prisma Specialist | `prisma/schema.prisma`, `prisma/migrations/**`, `docs/database/prisma-notes.md` | Owns all schema/migration changes; other agents request changes via Agent 2. |
| **Agent 3** (`sprint-events-contacts`) | Auth & Core Business API Engineer | `src/modules/events/**`, `src/modules/guests/**`, `src/app/api/v1/events/**`, `src/app/api/v1/contacts/**`, `tests/events-contacts.test.ts` | Preserves `src/modules/auth/**` & `users/**`; does not edit `prisma/schema.prisma`. |
| **Agent 4** (`sprint-voices-campaigns`) | Voice & Campaign Domain Engineer | `src/modules/voices/**`, `src/modules/campaigns/**`, `src/app/api/v1/voices/**`, `src/app/api/v1/campaigns/[campaignId]/route.ts`, `src/app/api/v1/campaigns/route.ts`, `pause/resume/cancel` routes, `tests/voices-campaigns.test.ts` | Keeps voice config provider-neutral; does not implement live Sarvam calls. |
| **Agent 5** (`sprint-calls-webhooks`) | Distributed Systems & Call Engineer | `src/modules/calls/**`, `src/modules/telephony/**`, `src/modules/webhooks/**`, `src/modules/rsvps/**`, `src/modules/reports/**`, `src/app/api/v1/campaigns/[campaignId]/start/route.ts`, `src/app/api/v1/campaigns/[campaignId]/calls/**`, `src/app/api/v1/calls/**`, `src/app/api/v1/webhooks/**`, `src/app/api/v1/rsvps/**`, `src/app/api/v1/dashboard/summary/route.ts`, `tests/calls-rsvps-dashboard.test.ts` | Bounded demo simulation only (max 5 guests, max 2 concurrent, max 1 retry); no real Exotel calls. |
| **Agent 6** (`sprint-verifier`) | Independent Verifier (6A Security + 6B QA) | `docs/backend/VERIFICATION_REPORT.md` (read-only on `src/`) | Runs at phase gates only (1 run + 1 targeted P0 recheck). |
| **Coordinator** | Lead Coordinator | `package.json`, `src/shared/*`, `src/infrastructure/*`, Git branch integration | Resolves integration issues and runs final build/test gate. |
