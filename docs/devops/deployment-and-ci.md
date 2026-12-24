# BakBak.ai — Deployment, CI/CD, and SRE Operations Guide

> **Owner:** DevOps & SRE (under Engineering Lead)  
> **Scope:** Git workflow, GitHub Actions CI, Worker containerization, Vercel vs. Worker boundaries, secrets management, health checks, observability, alerting, backups, and rollbacks.

---

## 1. Git Branching & Pull Request Strategy

BakBak.ai follows a **trunk-based, short-lived branch** workflow centered on a strictly protected `main` branch.

### 1.1 Branch Protection Rules (`main`)
- **Direct pushes disabled:** All changes to `main` must arrive via Pull Request (PR).
- **Required status checks:** The `Lint, Typecheck, Test & Build` (`quality-and-build`) job from `.github/workflows/ci.yml` must pass before merge.
- **Up-to-date branch requirement:** PR branches must be rebased/updated with `main` if stale before merging.
- **Code review:** At least **1 approving review** from an engineering peer or lead is required.
- **Linear history (recommended):** Use **Squash and Merge** to keep `main` commits atomic and easily revertible.

### 1.2 Branch Naming Conventions
Keep branches small, single-purpose, and short-lived (target < 1–2 days):

| Prefix | Purpose | Example |
| :--- | :--- | :--- |
| `be/` | Backend, API routes, Prisma, BullMQ workers, domain modules | `be/campaign-scheduler-worker` |
| `fe/` | Next.js App Router UI, components, styling | `fe/guest-csv-import` |
| `devops/` | CI/CD, Dockerfiles, health checks, observability | `devops/worker-dockerfile` |
| `fix/` | Bug fixes across any layer | `fix/exotel-webhook-signature` |
| `docs/` | Architecture, API, or operational documentation | `docs/deployment-and-ci` |

### 1.3 Small PR Policy
- Target **≤ 300–400 lines changed** per PR (excluding lockfiles/generated code).
- Separate schema migrations, domain module logic, and UI wiring into sequential PRs when a feature is large.
- Never bundle unrelated refactoring with a functional change.

---

## 2. CI Pipeline Architecture

The CI pipeline is defined in `.github/workflows/ci.yml` and triggers on:
- `pull_request` targeting `main`
- `push` to `main`

### 2.1 Current Pipeline (`quality-and-build` on `ubuntu-latest`, Node.js `22`)

| Step | Command | Purpose |
| :--- | :--- | :--- |
| 1. Checkout | `actions/checkout@v4` | Clones repository state. |
| 2. Setup Node | `actions/setup-node@v4` (`node-version: "22"`, `cache: "npm"`) | Enforces `engines.node >= 22.0.0` from `package.json` and caches `~/.npm`. |
| 3. Install | `npm ci` | Deterministic install from `package-lock.json`. |
| 4. Lint | `npm run lint` (`next lint`) | Enforces ESLint / Next.js rules (`eslint.config.mjs`). |
| 5. Typecheck | `npx tsc --noEmit` | Enforces strict TypeScript compilation across `src/` and `tests/`. |
| 6. Unit Tests | `npm test` (`vitest run`) | Runs Vitest unit/integration/authorization/webhook suites. |
| 7. Build | `npm run build` (`next build`) | Verifies Next.js 15 App Router production bundle & route compilation. |

> **Note:** `package.json` also provides `npm run format:check` (`prettier --check .`), which can be added as a fast pre-lint step in CI.

### 2.2 Planned CI Enhancements (Phase 1+)
Once Prisma (`prisma/schema.prisma`) and external dependencies stabilize, extend `.github/workflows/ci.yml` with:

1. **Dependency & Vulnerability Audit (`security-audit` job):**
   - Run `npm audit --audit-level=high` on every PR and on a weekly `schedule` cron (`0 6 * * 1`) to catch newly disclosed CVEs without blocking on low/info advisories.
2. **Prisma Schema & Migration Check (`db-validate` job):**
   - Run `npx prisma validate` to verify `prisma/schema.prisma` syntax.
   - Run `npx prisma migrate diff --from-schema-datasource prisma/schema.prisma --to-schema-datamodel prisma/schema.prisma --exit-code` (or `prisma migrate status` against an ephemeral CI Postgres service container) to ensure no unmigrated schema drift exists.
   - Run `npx prisma generate` before `typecheck`, `test`, and `build` once `@prisma/client` is introduced.
3. **Worker Docker Build Verification (`worker-build` job):**
   - Run `docker build -f Dockerfile.worker --target runner .` (no push on PRs) to guarantee the worker container image compiles cleanly whenever `src/workers/`, `src/modules/`, or `package.json` changes.

---

## 3. Docker Strategy for the External Node.js/TS Worker Process

Because BakBak.ai relies on **BullMQ + Redis** for durable background jobs, concurrency semaphores, and AI/telephony orchestration (`src/workers/`), the worker pool cannot run inside Vercel's ephemeral serverless functions. It is packaged as a standalone **multi-stage Docker image** (`Dockerfile.worker`).

### 3.1 Multi-Stage `Dockerfile.worker` Blueprint

```dockerfile
# Stage 1: Base & Dependencies
FROM node:22-alpine AS deps
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci

# Stage 2: Build TypeScript / Prisma Client
FROM node:22-alpine AS builder
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Uncomment in Phase 1 when Prisma is added:
# RUN npx prisma generate
# Compile worker entrypoint (e.g., via tsup/esbuild or tsc -p tsconfig.worker.json)
RUN npm run build:worker

# Stage 3: Minimal Production Runtime
FROM node:22-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

# Install tini for proper PID 1 signal forwarding & zombie reaping
RUN apk add --no-cache tini curl

# Run as non-root user
RUN addgroup --system --gid 1001 nodejs \
 && adduser --system --uid 1001 worker
USER worker

COPY --from=deps --chown=worker:nodejs /app/node_modules ./node_modules
COPY --from=builder --chown=worker:nodejs /app/dist ./dist
COPY --from=builder --chown=worker:nodejs /app/package.json ./package.json
# Uncomment in Phase 1 for Prisma runtime engines:
# COPY --from=builder --chown=worker:nodejs /app/prisma ./prisma

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD curl -fsS http://127.0.0.1:4000/health || exit 1

ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "dist/workers/index.js"]
```

### 3.2 Container Hardening & `.dockerignore`
- **Non-root execution:** Runs as UID/GID `1001` (`worker:nodejs`).
- **Signal handling (`SIGTERM` / `SIGINT`):** `tini` ensures `SIGTERM` from the container orchestrator reaches Node.js cleanly. The worker process must trap `SIGTERM`/`SIGINT`, call `worker.close()` on all BullMQ `Worker` instances (allowing in-flight call/TTS jobs to finish or safely re-queue), close Redis/Prisma connections, and exit `0` within the orchestrator's grace period (e.g., 30s).
- **`.dockerignore` exclusions:** Exclude `node_modules`, `.next`, `.git`, `.env*`, `tests/`, `docs/`, and `*.md` to keep build contexts fast and prevent accidental secret baking into image layers.

---

## 4. Web (Vercel) vs. Worker Deployment Boundaries

BakBak.ai separates **request-response web/API traffic** from **long-running stateful job execution** while sharing the same Modular Monolith codebase (`src/modules/`).

| Dimension | Web & API (`src/app/`) | Background Worker (`src/workers/`) |
| :--- | :--- | :--- |
| **Host Platform** | Vercel (Serverless / Fluid Compute) | External Container Host (e.g., Fly.io, Railway, Render, ECS/Cloud Run) |
| **Execution Model** | Short-lived HTTP requests, SSR, thin API routes, webhook ingestion | Long-lived Node.js 22 process (`24/7` daemon) |
| **Responsibilities** | Auth sessions, UI rendering, CRUD APIs, CSV upload validation, Exotel webhook signature verification & fast `200 OK` ack, enqueueing BullMQ jobs | Campaign fan-out, Redis concurrency semaphores, Sarvam AI (Bulbul TTS / Saaras STT) streaming/calls, Exotel outbound dialing, retries & DLQ routing |
| **Scaling Unit** | Automatic per-request horizontal scaling on Vercel | Container replica count + BullMQ `concurrency` per worker |
| **Network Constraints** | Must respond within serverless timeout limits; no persistent in-memory state | Holds persistent TCP connections to Redis (BullMQ) and PostgreSQL |
| **Shared Infrastructure** | PostgreSQL (via Prisma + connection pooling), Redis (rate limits / enqueueing), Object Storage (S3/R2/Vercel Blob) | PostgreSQL (via Prisma), Redis (BullMQ queues + distributed locks), Object Storage |

### 4.1 Boundary Rules
1. **No long-running AI/telephony loops in Vercel routes:** API routes (`src/app/api/**`) must only validate input (Zod), persist intent to PostgreSQL, enqueue a BullMQ job, and return immediately.
2. **Webhook fast-path:** Telephony webhooks (`src/modules/webhooks/`) verify signatures, persist raw/idempotent event state, enqueue follow-up processing if needed, and return `200 OK` within < 500ms.
3. **Database connection pooling:** Vercel serverless functions must use a pooled `DATABASE_URL` (e.g., PgBouncer / Neon pooler) to avoid exhausting PostgreSQL `max_connections` during traffic spikes, while workers can use direct or pooled connections with bounded pool sizes.

---

## 5. Environment & Secrets Management Strategy

### 5.1 Contract & Validation
- **Template:** `.env.example` is the canonical, committed template of all required and optional keys. Real credentials must **never** be committed.
- **Local Development:** Developers copy `.env.example` to `.env.local` (gitignored).
- **Runtime Validation:** `src/config/env.ts` validates `process.env` against `envSchema` (Zod) via `parseEnv()` / `getServerEnv()`. Missing or malformed variables fail fast with explicit key-level error messages.

### 5.2 Variable Inventory & Placement

| Category | Variables (`.env.example`) | Web (Vercel) | Worker Container | Notes |
| :--- | :--- | :---: | :---: | :--- |
| **App** | `NODE_ENV`, `NEXT_PUBLIC_APP_URL`, `LOG_LEVEL` | Yes | Yes | Only `NEXT_PUBLIC_*` is exposed to browser bundles. |
| **Worker Probe** | `WORKER_HEALTH_URL` | Optional | Yes (port `4000`) | Used by web/monitoring to probe worker health if reachable. |
| **Database** | `DATABASE_URL` | Yes (Pooled) | Yes | Source of truth via Prisma. |
| **Redis** | `REDIS_URL` | Yes | Yes | TLS (`rediss://`) required in staging/production. |
| **Auth** | `AUTH_SECRET`, `AUTH_URL` | Yes | No | `AUTH_SECRET` must be ≥ 16 chars (recommend 32+ random bytes). |
| **Sarvam AI** | `SARVAM_API_KEY`, `SARVAM_BASE_URL` | If previewing TTS | Yes | Never expose `SARVAM_API_KEY` to client code. |
| **Exotel** | `EXOTEL_ACCOUNT_SID`, `EXOTEL_API_KEY`, `EXOTEL_API_TOKEN`, `EXOTEL_SUBDOMAIN`, `EXOTEL_CALLER_ID`, `EXOTEL_WEBHOOK_SECRET` | `WEBHOOK_SECRET` (+ API creds if initiating) | Yes | Proposed; subject to technical validation. |
| **Storage** | `STORAGE_PROVIDER`, `STORAGE_BUCKET`, `STORAGE_REGION`, `STORAGE_ENDPOINT`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | Yes | Yes | S3 / R2 / Vercel Blob compatible. |

### 5.3 Operational Rules
- **Environment isolation:** Maintain strictly separate credentials and databases/buckets for `development`, `preview/staging`, and `production`.
- **Platform secret stores:** Store production secrets in **Vercel Environment Variables** (scoped to Production vs. Preview) and the **Worker host's encrypted secret manager** (e.g., Fly Secrets / AWS Secrets Manager / Railway Variables).
- **Rotation:** Rotate `AUTH_SECRET`, `EXOTEL_WEBHOOK_SECRET`, `SARVAM_API_KEY`, and storage keys every 90 days or immediately upon suspected exposure.
- **PII & Secret Redaction:** All application and worker logs must pass through `src/shared/logging/logger.ts` so phone numbers, guest PII, tokens, and API keys are never written to stdout/log aggregators.

---

## 6. Health Checks, Monitoring, Alerting, Backup & Rollback

### 6.1 Health Checks

#### Web Health Endpoint: `GET /api/health`
- **Purpose:** Liveness and readiness probe for Vercel, uptime monitors, and post-deploy smoke tests.
- **Checks:**
  1. App process responsiveness & `env.ts` validity.
  2. PostgreSQL connectivity (`SELECT 1` with short timeout, e.g., 2s).
  3. Redis connectivity (`PING` with short timeout, e.g., 2s).
- **Response Contract:**
  - `200 OK` when core dependencies are healthy:
    ```json
    {
      "status": "ok",
      "service": "bakbak-web",
      "timestamp": "2026-12-22T08:00:00.000Z",
      "checks": { "postgres": "ok", "redis": "ok" }
    }
    ```
  - `503 Service Unavailable` if PostgreSQL or Redis fails, returning `"status": "degraded"` without leaking connection strings or stack traces.

#### Worker Health Endpoint: `GET /health` (Port `4000`, `WORKER_HEALTH_URL`)
- **Purpose:** Container orchestrator `HEALTHCHECK` and external uptime monitoring.
- **Checks:**
  1. BullMQ worker loop is running and not shutting down (`isClosing === false`).
  2. Redis connection is `ready`.
  3. PostgreSQL connectivity check (`SELECT 1`).
- **Response Contract:** `200 OK` (`{ "status": "ok", "service": "bakbak-worker", ... }`) or `503 Service Unavailable` during drain/dependency outage.

### 6.2 Structured Monitoring & Logging
- **Format:** Emit single-line **structured JSON logs** via `src/shared/logging/logger.ts` with `level`, `timestamp`, `service` (`web` | `worker`), `requestId` / `jobId`, `campaignId`, and `durationMs`.
- **Log Level:** `LOG_LEVEL="info"` in production (`"debug"` reserved for local/ephemeral troubleshooting).
- **Key Metrics to Track:**
  - **Web/API:** HTTP 5xx rate, p95/p99 latency on `/api/**`, Exotel webhook failure rate.
  - **Worker:** Job throughput, job processing duration, retry count, Redis memory usage, active concurrency semaphore utilization.

### 6.3 Queue & Dead-Letter Queue (DLQ) Alerting
Configure alerts (Slack / Email / PagerDuty via log/metrics sink) on the following thresholds:

| Signal | Threshold / Condition | Severity | Action |
| :--- | :--- | :--- | :--- |
| `/api/health` or `/health` down | 2 consecutive failed probes (≥ 60s) | **Critical** | Page on-call; inspect DB/Redis/deployment. |
| BullMQ DLQ / Failed Jobs | `failed` count > 0 for webhook/RSVP jobs, or > 5% failure rate in 5m | **High** | Inspect job error payload; verify Sarvam/Exotel upstream status. |
| Queue Backlog / Lag | Waiting jobs > 500 or oldest job age > 5 minutes | **Warning** | Check worker replica count, Redis CPU/memory, and semaphore limits. |
| HTTP 5xx Spike | > 2% 5xx rate over 5 minutes | **High** | Correlate with recent Vercel deployment and DB latency. |

### 6.4 Backup Strategy
- **PostgreSQL (Source of Truth):**
  - Enable automated **daily snapshots** + **Point-in-Time Recovery (PITR)** / WAL archiving on the managed Postgres provider (minimum 7-day retention for staging, 30-day retention for production).
  - Test restore procedures monthly into an isolated non-production database to verify backup integrity.
- **Object Storage (Audio/Media):**
  - Enable bucket versioning and lifecycle rules (retain raw generated TTS/recording artifacts per compliance policy; expire temporary staging files).
- **Redis (Ephemeral/Queue State):**
  - Enable RDB/AOF persistence on managed Redis so in-flight BullMQ jobs survive a Redis restart, while treating PostgreSQL as the ultimate source of truth for campaign/RSVP state.

### 6.5 Rollback Strategy
1. **Web (Vercel):**
   - Use **Vercel Instant Rollback** in the Vercel dashboard/CLI to promote the previous known-good production deployment in seconds.
2. **Worker (Docker Container Host):**
   - Tag every release image with the Git SHA (`bakbak-worker:<git-sha>`), never rely solely on `:latest`.
   - Roll back by redeploying the previous immutable image tag (`bakbak-worker:<previous-sha>`), allowing `SIGTERM` graceful drain of active jobs.
3. **Database Migrations (Prisma — Expand & Contract):**
   - **Never** ship destructive schema changes (`DROP COLUMN`, `DROP TABLE`, breaking type changes) in the same PR as application code that stops reading them.
   - Follow **Expand → Migrate → Contract**:
     1. *Expand:* Add nullable columns/tables; deploy code that writes both or tolerates nulls.
     2. *Backfill:* Populate data safely in batches.
     3. *Contract:* Remove legacy columns only after the previous app version is no longer running and rollback to it is unnecessary.
   - This guarantees that rolling back the Web or Worker binary never breaks against the live PostgreSQL schema.
