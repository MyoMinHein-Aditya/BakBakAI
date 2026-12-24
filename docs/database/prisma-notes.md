# BakBak.ai — Prisma & PostgreSQL Implementation Notes (Phase 1)

> **Status:** Phase 1 Schema & Client Foundation  
> **Source of Truth:** `prisma/schema.prisma` (PostgreSQL)  
> **PRD Availability:** `BakBak-PRD-v1.md` is not present in the workspace. All PRD-dependent fields, enum values, and defaults are kept minimal/nullable and marked `[UNVERIFIED - Awaiting PRD v1.0]`.

---

## 1. Domain Separation & Schema Highlights

- **Strict `CallStatus` vs. `RsvpStatus` Separation (ADR-005):**
  - `CallStatus`: `QUEUED`, `INITIATED`, `RINGING`, `ANSWERED`, `COMPLETED`, `FAILED`, `BUSY`, `NO_ANSWER`, `CANCELLED`.
  - `RsvpStatus`: `CONFIRMED`, `DECLINED`, `MAYBE`, `CALLBACK_REQUESTED`, `UNCLEAR`, `PENDING`.
  - `Rsvp` tracks `status` (default `PENDING`), `source` (`SYSTEM_DEFAULT | AI_EXTRACTED | HOST_MANUAL`), `needsManualReview` (boolean), and `latestCallAttemptId`. A `COMPLETED` call never implies `CONFIRMED` RSVP.
- **Tenant Isolation:** Every host-owned table (`VoiceProfile`, `VoiceConsent`, `Event`, `Guest`, `Campaign`, `CallJob`, `CallAttempt`, `Transcript`, `Rsvp`, `ExportJob`, `AuditLog`, and host-scoped `OptOut`) includes `userId` (`user_id`) indexed for tenant-scoped queries.
- **Soft Deletes & Compliance Retention:** `User`, `Event`, and `Guest` include `deletedAt` (`deleted_at`). `OptOut`, `VoiceConsent`, and `AuditLog` have no soft-delete column and use `onDelete: Restrict` (or `SetNull` on `AuditLog.userId`) so compliance and audit records survive account/event deletion.
- **Dead-Letter Persistence:** `DeadLetterJob` (`dead_letter_jobs`) stores exhausted BullMQ jobs for ops inspection and manual replay.

---

## 2. Partial Unique Index SQL Notes (Phase 1 Migrations)

Prisma schema syntax does not natively express PostgreSQL partial unique indexes (`WHERE ...`) or `CHECK` constraints. Add the following raw SQL statements to the initial migration generated via `prisma migrate dev --create-only`:

### 2.1 `opt_outs` (Scope-Dependent Uniqueness)
Enforces one `GLOBAL` opt-out per phone number (`user_id IS NULL`) and one `HOST` opt-out per `(user_id, phone_e164)` (`user_id IS NOT NULL`), plus a `CHECK` constraint enforcing scope/tenant consistency:

```sql
CREATE UNIQUE INDEX opt_outs_global_phone_uq
  ON opt_outs (phone_e164)
  WHERE scope = 'GLOBAL' AND user_id IS NULL;

CREATE UNIQUE INDEX opt_outs_host_phone_uq
  ON opt_outs (user_id, phone_e164)
  WHERE scope = 'HOST' AND user_id IS NOT NULL;

ALTER TABLE opt_outs
  ADD CONSTRAINT opt_outs_scope_user_chk CHECK (
    (scope = 'GLOBAL' AND user_id IS NULL) OR
    (scope = 'HOST' AND user_id IS NOT NULL)
  );
```

### 2.2 `guests` (Soft-Delete-Aware Deduplication)
`prisma/schema.prisma` currently defines `@@unique([eventId, phoneE164])` as a baseline constraint. If soft-deleted guests should be re-addable to the same event without conflict (`[UNVERIFIED - Awaiting PRD v1.0]`), replace the full unique constraint in SQL with a partial unique index:

```sql
-- Optional replacement if soft-deleted guests may be re-imported:
DROP INDEX IF EXISTS guests_event_id_phone_e164_key;

CREATE UNIQUE INDEX guests_event_phone_active_uq
  ON guests (event_id, phone_e164)
  WHERE deleted_at IS NULL;
```

### 2.3 `call_attempts` (Provider Call SID Uniqueness)
`prisma/schema.prisma` defines `@@unique([provider, providerCallSid])`. PostgreSQL allows multiple `NULL` values for `provider_call_sid` in a standard unique index, and a partial unique index makes that intent explicit and keeps the index smaller before a `provider_call_sid` is assigned:

```sql
-- Optional explicit partial unique index equivalent:
DROP INDEX IF EXISTS call_attempts_provider_provider_call_sid_key;

CREATE UNIQUE INDEX call_attempts_provider_sid_uq
  ON call_attempts (provider, provider_call_sid)
  WHERE provider_call_sid IS NOT NULL;
```

---

## 3. Migration Safety & Rollout Rules

1. **Generate SQL First:** Always run `npx prisma migrate dev --create-only --name <name>` locally, inspect the generated `migration.sql`, and append any partial unique indexes or `CHECK` constraints before applying.
2. **Expand-and-Contract:** Never drop or rename columns/tables in a single deployment while old Next.js or worker replicas are running. Add nullable columns/tables first, backfill, deploy code reading/writing the new shape, then drop legacy columns in a follow-up migration.
3. **Zero-Downtime Indexing:** For large production tables (`call_jobs`, `call_attempts`, `webhook_events`, `audit_logs`), prefer `CREATE INDEX CONCURRENTLY` outside a transaction block when adding indexes post-launch.
4. **CI/CD Deployment:** Run `npx prisma migrate deploy` as a dedicated pre-start release step (never `prisma db push` in production).

---

## 4. Auth.js v5 & Prisma Adapter (`@auth/prisma-adapter@2.11.3`)

- **Database Sessions:** Auth.js uses PostgreSQL-backed sessions (`strategy: "database"`), keeping Redis dedicated to BullMQ queues, locks, and rate limits.
- **`User` & `User.id` Mapping:**
  - `User.id` uses `String @id @default(uuid())` (stored as `TEXT` in PostgreSQL to remain compatible with all domain foreign keys `user_id`), and serves as the single internal identity across `Account`, `Session`, and all tenant-owned domain tables (`events`, `guests`, `campaigns`, `call_jobs`, `call_attempts`, `transcripts`, `rsvps`, `opt_outs`, `export_jobs`, `audit_logs`).
  - `User` includes `email` (`@unique`), `emailVerified DateTime? @map("email_verified")`, `image String?`, and `role UserRole @default(HOST)` (`HOST | ADMIN`).
- **Adapter Models:**
  - `Account` (`accounts`): `userId` (`user_id`), `type`, `provider`, `providerAccountId` (`provider_account_id`), `refresh_token`, `access_token`, `expires_at`, `token_type`, `scope`, `id_token`, `session_state`, with `@@unique([provider, providerAccountId])` and `onDelete: Cascade` to `User`.
  - `Session` (`sessions`): `sessionToken` (`session_token`, `@unique`), `userId` (`user_id`), `expires`, with `onDelete: Cascade` to `User`.
  - `VerificationToken` (`verification_tokens`): `identifier`, `token`, `expires`, with `@@unique([identifier, token])`.
- **Migration Notes:**
  - Generate the migration with `npx prisma migrate dev --create-only --name authjs_v5_foundation` and review `migration.sql` before applying.
  - Because `User.id` changed from `@default(cuid())` to `@default(uuid())` only at the Prisma client default level (column type remains `TEXT`), existing rows are unaffected; new rows created via Prisma/Auth.js receive UUIDs.
  - `Account` and `Session` use `onDelete: Cascade` so hard-deleting a `User` cleans up auth records, while domain/compliance tables (`OptOut`, `VoiceConsent`, `AuditLog`) retain `Restrict`/`SetNull` and `User` uses soft-delete (`deletedAt`) in normal user flows.

---

## 5. Prisma 7 Configuration & Validation Results

### Prisma 7.10.1 `prisma.config.ts`
`prisma` and `@prisma/client` are installed at `7.10.1`. Prisma 7 no longer supports `url` or `directUrl` inside `prisma/schema.prisma` (`datasource db`); connection URLs for Migrate/CLI live in `prisma.config.ts`.
- `prisma.config.ts` configures `schema: "prisma/schema.prisma"` and `migrations.path: "prisma/migrations"`, and reads `process.env.DATABASE_URL || process.env.DIRECT_URL` safely without throwing when env vars are absent during build or `prisma generate`.

### Validation, Migration & Generation Results
Commands executed with inline `DATABASE_URL` and `DIRECT_URL` (`postgresql://postgres:postgres@localhost:5432/bakbak?schema=public`; no `.env` file created):
- `npx prisma validate`: **Passed** (`Loaded Prisma config from prisma.config.ts.`, `The schema at prisma\schema.prisma is valid`).
- `npx prisma migrate dev --name init`: **Passed** — created and applied migration `20261222105001_init` (`prisma/migrations/20261222105001_init/migration.sql` + `prisma/migrations/migration_lock.toml`), creating all 18 tables (`users`, `accounts`, `sessions`, `verification_tokens`, `voice_profiles`, `voice_consents`, `events`, `guests`, `campaigns`, `call_jobs`, `call_attempts`, `transcripts`, `rsvps`, `opt_outs`, `webhook_events`, `export_jobs`, `audit_logs`, `dead_letter_jobs`) and 9 enums.
- `npx prisma migrate status`: **Passed** (`1 migration found in prisma/migrations`, `Database schema is up to date!`).
- `npx prisma generate`: **Passed** (`Generated Prisma Client (v7.10.1) to .\node_modules\@prisma\client in 1.49s`).
- `npx tsc --noEmit prisma.config.ts`: **Passed** (0 errors).

---

## 6. MVP Backend Fields Migration (`20261222112103_mvp_backend_fields`)

Added minimal, non-destructive nullable/defaulted columns and indexes to align `prisma/schema.prisma` with `docs/backend/API_CONTRACTS.md`:
- `Event` (`events`): `eventType` (`event_type`), `venueAddress` (`venue_address`), `languageCode` (`language_code`), `scriptTemplate` (`script_template`)
- `Guest` (`guests`): `isEligible` (`is_eligible`, `Boolean @default(true)`) + index `@@index([eventId, isEligible, deletedAt])`
- `VoiceProfile` (`voice_profiles`): `gender` (`String?`)
- `Campaign` (`campaigns`): `languageCode` (`language_code`), `metadata` (`Json?`)
- `Rsvp` (`rsvps`): `reviewedByUserId` (`reviewed_by_user_id`), `reviewedAt` (`reviewed_at`)

Validation & generation results (`DATABASE_URL="postgresql://postgres:postgres@localhost:5432/bakbak?schema=public"`):
- `npx prisma validate`: **Passed**
- `npx prisma migrate dev --name mvp_backend_fields`: **Passed** (`20261222112103_mvp_backend_fields`)
- `npx prisma generate`: **Passed** (`@prisma/client` v7.10.1)

> [!WARNING]
> **Local Port 5432 Conflict Observed:** On this host, a local Windows `postgres` process (PID `7676`) was also listening on `0.0.0.0:5432` / `[::]:5432` alongside `com.docker.backend` (PID `11184` for `bakbak-postgres`). Prisma CLI commands targeting `localhost:5432` connected to the local Windows `postgres` instance (creating database `bakbak` there and applying `20261222105001_init`), while `docker exec bakbak-postgres psql -U postgres -d bakbak -c "\dt"` still showed no relations inside the Docker container. Stop the host PostgreSQL service or remap the Docker host port before running `prisma migrate deploy` against `bakbak-postgres`.
