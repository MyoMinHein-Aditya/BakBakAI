# BakBak.ai

B2C AI-powered event invitation and RSVP telephony platform.

## Tech Stack

- **Web & API:** Next.js 15 App Router, TypeScript (strict), Tailwind CSS (Black / White / Grayscale)
- **Database:** PostgreSQL + Prisma ORM (source of truth)
- **Queue & Coordination:** Redis + BullMQ + Node.js/TypeScript background workers
- **AI & Telephony:** Sarvam AI (Bulbul TTS, Saaras STT), Exotel (proposed; subject to validation)
- **CI/CD & Hosting:** GitHub Actions, Vercel (web), external container host (workers)

## Local Setup

1. **Prerequisites:** Node.js `>= 22.0.0`, npm `>= 10.0.0`, PostgreSQL, and Redis.
2. **Install dependencies:**
   ```bash
   npm install
   ```
3. **Configure environment variables:**
   ```bash
   cp .env.example .env.local
   ```
   Fill in placeholder values in `.env.local`. Never commit `.env*` files or real credentials.
4. **Run verification checks:**
   ```bash
   npm run lint
   npx tsc --noEmit
   npm test
   npm run build
   ```
5. **Start and stop the complete local development environment:**
   - **Windows (PowerShell):**
     ```powershell
     .\start.ps1   # Starts PostgreSQL (Docker :5433), Redis (:6379), Next.js (:3000), and BullMQ Worker (:4000)
     .\end.ps1     # Safely stops only project-managed processes & containers (preserves volumes & data)
     ```
   - **Linux / macOS:**
     ```bash
     chmod +x start.sh end.sh
     ./start.sh
     ./end.sh
     ```
   Runtime logs and PID state are stored in `.bakbak-dev/` (gitignored).
   You can also start only the web server manually with `npm run dev`.

## Repository Structure

- `src/app/` — Next.js 15 App Router pages and thin API route handlers
- `src/modules/` — Independent domain modules (`auth`, `users`, `events`, `guests`, `voices`, `campaigns`, `calls`, `telephony`, `ai-speech`, `rsvps`, `reports`, `compliance`, `webhooks`)
- `src/components/` — Reusable UI components
- `src/infrastructure/` — PostgreSQL/Prisma, Redis/cache/rate limiting, and BullMQ queue setup
- `src/shared/` — API responses, errors, request validation, logging, and shared types
- `src/config/` — Zod-validated environment configuration (`env.ts`)
- `src/workers/` — External BullMQ worker entrypoints
- `prisma/` — PostgreSQL schema and migrations (Phase 1)
- `tests/` — Automated test suites
- `docs/` — Architecture and requirements documentation
- `.github/workflows/` — GitHub Actions CI workflows
