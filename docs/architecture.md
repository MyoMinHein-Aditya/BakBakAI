# BakBak.ai — Phase 0 Architecture Foundation

## Overview
BakBak.ai is structured as a **Modular Monolith** built on Next.js 15 App Router and strict TypeScript, paired with an external Node.js/TypeScript **Worker Pool** (BullMQ + Redis) for durable background jobs and telephony orchestration.

## Directory Layout
- `src/app/` — Next.js 15 App Router pages, layouts, and thin API route handlers (no business logic).
- `src/modules/` — Independent domain modules (`auth`, `users`, `events`, `guests`, `voices`, `campaigns`, `calls`, `telephony`, `ai-speech`, `rsvps`, `reports`, `compliance`, `webhooks`).
- `src/components/` — Reusable UI components (Strict Black / White / Grayscale design system).
- `src/lib/` — Cross-cutting infrastructure utilities (centralized error classes, PII-redacting structured logger, API response helpers, Zod validation helpers).
- `src/config/` — Zod-validated environment configuration (`env.ts`).
- `src/types/` — Shared domain & API contract types (`CallStatus`, `RsvpStatus`, `ApiResponse`).
- `src/workers/` — External Node.js/TS BullMQ worker pool entrypoints (deployed separately from Vercel serverless functions).
- `prisma/` — PostgreSQL schema & migrations (to be authored in Phase 1).
- `tests/` — Vitest unit, integration, authorization, and webhook tests.
