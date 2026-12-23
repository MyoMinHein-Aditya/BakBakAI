# BakBak.ai — Database Validation Report

**Target Database:** Docker PostgreSQL 16 (`bakbak-postgres`) at `localhost:5433/bakbak`  
*(Host Windows PostgreSQL on `localhost:5432` was NOT touched.)*

## Migrations Applied (`npx prisma migrate deploy`)
1. `20261222112103_mvp_backend_fields` (previously applied)
2. Initial Phase 1 Auth/Foundation migration (previously applied)
3. **`20261223084500_add_user_password_hash`** — Applied 2026-12-23 (`users.password_hash`)
4. **`20261223091500_add_event_agents`** — Applied 2026-12-23 (`AgentProvisioningStatus` enum + `event_agents` table with FK to `users` and `events`, unique `event_id`, unique `(provider, provider_agent_id)`)

## Validation Commands
- `npx prisma migrate deploy` — **4 migrations found; all applied successfully**
- `npx prisma generate` — **Prisma Client v7.10.1 generated**
- `npx prisma validate` — **Schema valid**
