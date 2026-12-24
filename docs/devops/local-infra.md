# BakBak.ai — Local Infrastructure, Env, CI & Worker Blueprint

> **Scope:** Phase 1 local development setup (`docker-compose.yml`), environment validation (`src/config/env.ts`, `.env.example`), GitHub Actions CI (`.github/workflows/ci.yml`), and Vercel vs. external worker deployment boundaries (`Dockerfile.worker`, `.dockerignore`).

---

## 1. Local Development Infrastructure (`docker-compose.yml`)

`docker-compose.yml` provisions local **PostgreSQL 16** (`postgres:16-alpine`) and **Redis 7** (`redis:7-alpine`) with healthchecks and named volumes (`bakbak_postgres_data`, `bakbak_redis_data`).

### Quick Start

```bash
# 1. Copy environment template
cp .env.example .env.local

# 2. Start PostgreSQL 16 & Redis 7 in background
docker compose up -d

# 3. Verify both containers report (healthy)
docker compose ps

# 4. Generate Prisma client & apply migrations (once schema is present)
npx prisma generate
npx prisma migrate dev
```

### Default Local Endpoints

| Service           | Host Port | Credentials / Flags              | Healthcheck                        |
| :---------------- | :-------- | :------------------------------- | :--------------------------------- |
| **PostgreSQL 16** | `5432`    | `postgres:postgres`, DB `bakbak` | `pg_isready -U postgres -d bakbak` |
| **Redis 7**       | `6379`    | `--appendonly yes` (AOF enabled) | `redis-cli ping`                   |

To stop services while preserving data volumes: `docker compose down`. To wipe local data: `docker compose down -v`.

### Host Port Conflict Note (Windows / Local PostgreSQL)

If a local host PostgreSQL instance is already listening on port `5432`, `localhost:5432` may route to the host service instead of the `bakbak-postgres` container. Either stop the local PostgreSQL service before running `npx prisma migrate dev` / `npx prisma migrate deploy`, or override `POSTGRES_PORT` (for example `POSTGRES_PORT=5433` with matching `DATABASE_URL` and `DIRECT_URL` ports).

---

## 2. Environment Validation (`src/config/env.ts` & `.env.example`)

- **Lazy evaluation (`getServerEnv()`):** `src/config/env.ts` only parses `process.env` when `getServerEnv()` is called at runtime. Never call `getServerEnv()` at module top-level in Next.js routes or shared modules so `next build` succeeds in CI without runtime secrets.
- **`DIRECT_URL`:** Added as an optional string in `envSchema` and templated in `.env.example`. In production (e.g., Neon/Supabase/PgBouncer), `DATABASE_URL` holds the pooled connection string for Vercel serverless functions while `DIRECT_URL` holds the direct Postgres URL for `prisma migrate deploy`.
- **`AUTH_SECRET`:** Enforced minimum raised from `16` to `32` characters in `envSchema` (`AUTH_SECRET.min(32)`). Generate a local/prod secret with `openssl rand -base64 32`.
- **Auth.js v5 & Google OAuth (`AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET`):** Both are server-only variables (never `NEXT_PUBLIC_`) and are marked `.min(1).optional()` in `envSchema` so `next build` and non-OAuth unit tests do not crash when OAuth credentials are absent, while rejecting empty strings when provided.
  - **Local callback URL:** Register `http://localhost:3000/api/auth/callback/google` as an Authorized Redirect URI in Google Cloud Console and set `AUTH_URL="http://localhost:3000"` in `.env.local`.
  - **Vercel / Production callback URL:** Register `https://<your-domain>/api/auth/callback/google` in Google Cloud Console and configure `AUTH_SECRET`, `AUTH_GOOGLE_ID`, `AUTH_GOOGLE_SECRET` (and `AUTH_URL` for custom domains if needed) in Vercel Project Environment Variables.

---

## 3. CI Pipeline (`.github/workflows/ci.yml`)

The `quality-and-build` job runs on `pull_request` and `push` to `main` on `ubuntu-latest` with Node.js `22` and a `redis:7-alpine` service container (`6379:6379`) for live queue/Redis integration tests:

1. **Concurrency cancellation:** `group: ${{ github.workflow }}-${{ github.ref }}` with `cancel-in-progress: true` cancels superseded PR runs.
2. **Prisma generate & validate:** Runs `npx prisma generate` and `npx prisma validate` using dummy `DATABASE_URL` and `DIRECT_URL` values so no live database or secret is required in CI.
3. **Quality & Build gates:** `npm run lint`, `npx tsc --noEmit`, `npm test` (with `REDIS_URL=redis://localhost:6379`), and `npm run build`.
4. **Formatting (`npm run format:check`):** Currently kept as a local developer check (`npm run format` to fix) rather than a blocking CI gate because existing repository files have Prettier formatting drift.

---

## 4. Vercel vs. External Worker Compatibility (`Dockerfile.worker`)

BakBak.ai uses a **split runtime** over a shared Modular Monolith (`src/modules/`):

| Runtime                     | Host                    | Execution Model              | Responsibilities                                                          |
| :-------------------------- | :---------------------- | :--------------------------- | :------------------------------------------------------------------------ |
| **Web & API (`src/app/`)**  | Vercel (Serverless)     | Short-lived HTTP requests    | Auth, UI, CRUD APIs, webhook fast-ack (`200 OK`), BullMQ job enqueueing   |
| **Worker (`src/workers/`)** | External Container Host | Long-lived Node.js 22 daemon | BullMQ consumers, Redis semaphores, Sarvam TTS/STT, Exotel outbound calls |

### Why Workers Cannot Run on Vercel

- Vercel serverless functions have strict execution timeouts and no persistent background event loop for BullMQ `Worker` instances or long-lived Redis/telephony connections.
- `Dockerfile.worker` packages the worker as a multi-stage `node:22-alpine` image with:
  - **`tini` (`/sbin/tini --`)** as PID 1 to forward `SIGTERM`/`SIGINT` cleanly for graceful `worker.close()` shutdown.
  - **Non-root user (`worker:nodejs`, UID/GID `1001`)**.
  - **`HEALTHCHECK` on `http://127.0.0.1:4000/health`** matching `WORKER_HEALTH_URL` and `src/workers/health.ts`.
  - **`.dockerignore`** excluding `.env*`, `.git`, `.next`, `node_modules`, `tests/`, and `docs/` so secrets and test artifacts are never baked into image layers.

### Local Worker Container Smoke Build

```bash
docker build -f Dockerfile.worker -t bakbak-worker:local .
```
