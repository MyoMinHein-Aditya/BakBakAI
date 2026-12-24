# BakBak.ai — Security Hardening, Data Management & Optimization Report

**Date:** 2026-12-23

## 1. Security Hardening Implemented
- **HTTP Security Headers** (`next.config.ts`): Added `Content-Security-Policy` (compatible with Google OAuth & Google Fonts), `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Referrer-Policy: strict-origin-when-cross-origin`, `Permissions-Policy`, and production `Strict-Transport-Security`. Preserved `serverExternalPackages: ["bullmq", "ioredis"]` and `poweredByHeader: false`.
- **Distributed Rate Limiting** (`src/infrastructure/cache/rate-limit.ts`): Redis-backed fixed-window limiter with graceful fail-open when Redis is unavailable. Applied to:
  - `POST /api/v1/auth/login` (20 req/min per IP)
  - `POST /api/v1/auth/register` (10 req/min per IP)
  - `POST /api/v1/campaigns/[campaignId]/start` (5 req/min per user+campaign)
  - `POST /api/v1/data/reset` (5 req/min per user)
- **Redis Caching Layer** (`src/infrastructure/cache/cache.ts`): Tenant-isolated cache keys (`bakbak:user:{userId}:dashboard`, `bakbak:user:{userId}:events`, `bakbak:event:{eventId}:summary`), 30s TTL on `getDashboardOverview()`, invalidated on data reset, graceful fail-open when Redis is unreachable. PostgreSQL remains the source of truth.

## 2. Controlled Data & Reset Management
Primary navigation remains strictly **`Dashboard`** and **`Events`**. `Data & Reset` is placed in the secondary account footer (`public/data.html`):
- **`GET /api/v1/data/status`**: DB health + latency, Redis health, last backup export timestamp, and strictly user-scoped counts (`events`, `guests`, `campaigns`, `calls`, `rsvps`).
- **`GET /api/v1/data/backup`**: Downloadable JSON backup of the authenticated user's business data (excludes passwords, tokens, and provider secrets), recorded in `AuditLog` (`DATA_BACKUP_EXPORTED`).
- **`POST /api/v1/data/reset`**:
  - `scope: "event"` — requires `confirmation: "RESET"` + ownership check.
  - `scope: "all_user_data"` — requires `confirmation: "RESET"` + `secondConfirmation: true`.
  - Runs inside a single PostgreSQL transaction in FK-safe deletion order, writes an `AuditLog` entry, and invalidates Redis caches.
  - **Full database reset** is intentionally NOT exposed in the application UI or API.

## 3. Preserved Integrations
- Working Bolna agent provisioning, Test Call, and built-in Batch Campaign execution were **NOT** rewritten.
- Independent Sarvam integration (`src/modules/voice-providers/sarvam.adapter.ts`) remained completely untouched.
- Auth.js v5 database-backed session architecture preserved (no competing JWT system added).

## 4. Remaining Risks / Operational Notes
- Rotate `AUTH_GOOGLE_SECRET` in Google Cloud Console if it was previously shared outside `.env.local`.
- Configure `BOLNA_WEBHOOK_SECRET` and a public HTTPS `NEXT_PUBLIC_APP_URL` before running live production campaigns.
- `next build` should only be run when `next dev` is stopped to avoid `.next/` chunk conflicts.
