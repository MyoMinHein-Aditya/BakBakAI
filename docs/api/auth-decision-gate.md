# BakBak.ai — Phase 1 Authentication Decision Gate

**Status:** Pending Approval (Kalpataru, Engineering Lead)  
**Author:** Backend & Authentication Engineer (Phase 1 Foundation)  
**Scope:** B2C Event Host authentication for Next.js 15 App Router (`src/modules/auth/*`, `src/modules/users/*`)  
**Current State:** Provider-neutral `AuthProvider` interface and fail-closed `requireAuth(req)` guard implemented in `src/modules/auth/`. **No paid auth service or vendor SDK has been installed or committed.**

---

## 1. Decision Context & Requirements

BakBak.ai is a B2C AI-powered event invitation and RSVP telephony platform targeting Indian event hosts. Based on `docs/api/backend-standards.md` and `docs/database/schema-design.md`, the chosen authentication mechanism MUST satisfy:

1. **HTTP-Only Cookie Sessions:** Interactive sessions use `HttpOnly`, `Secure` (production), `SameSite=Lax` (or `Strict`) cookies signed/encrypted with `AUTH_SECRET` (`getServerEnv()`).
2. **Strict `userId` Tenant Isolation:** Every protected route resolves `AuthActor` (`{ userId, role }`) server-side via `requireAuth(req)` and scopes all Prisma queries by `userId`.
3. **B2C Indian Mobile UX:** Hosts primarily operate from mobile/desktop browsers with Indian phone numbers (`+91`) or Google accounts.
4. **Phase 1 Velocity vs. Operational Overhead:** Must be shippable within the Phase 1 timeline without blocking downstream Event, Guest, Campaign, and Telephony modules.

---

## 2. Option Evaluation

### Option A: Phone OTP (Custom SMS OTP + Signed HTTP-Only Session Cookie)

- **How it works:** Host enters `+91` phone number -> backend generates 6-digit OTP (stored hashed in Redis with TTL + attempt counter) -> dispatches SMS via Exotel/MSG91/Twilio -> verifies OTP -> issues HMAC/JWE `HttpOnly` session cookie mapped to `User.id`.
- **Security:**
  - Strongest alignment with `AUTH_SECRET` HTTP-only cookies and zero third-party token leakage.
  - Requires explicit rate limiting (per-phone, per-IP, exponential backoff) and short OTP TTL (e.g., 5 min, max 3-5 attempts) to prevent SMS pumping and brute-force attacks.
  - Phone number serves as verified caller identity, which can also help establish trust for B2C hosts.
- **Cost:**
  - No per-MAU SaaS fee; pay-per-SMS (~INR 0.15–0.25/SMS in India via MSG91/Exotel, or ~$0.05/verification via Twilio Verify).
  - Vulnerable to SMS pumping fraud without strict IP/captcha/rate-limit controls.
- **Operational:**
  - **India DLT Registration:** Sending transactional OTP SMS in India requires TRAI DLT entity + header + template registration, which can take **3–7 business days** if not already approved.
  - Full ownership of session rotation, revocation, and Redis OTP state.
- **Integration Trade-offs:**
  - Clean 1:1 mapping to `User` table in PostgreSQL (`phoneE164`) and `AuthProvider` interface.
  - Zero external auth SDK bloat.

---

### Option B: NextAuth / Auth.js (v5)

- **How it works:** Open-source Next.js native auth (`next-auth@5`) supporting Google OAuth, Email Magic Links, and/or Credentials/OTP providers, backed by Prisma Adapter (`@auth/prisma-adapter`) or JWT/database sessions.
- **Security:**
  - Battle-tested CSRF protection, `HttpOnly` encrypted session cookies using `AUTH_SECRET`, and standard OAuth/PKCE flows.
  - Built-in Prisma adapter keeps `User` / `Account` / `Session` in our own PostgreSQL database.
- **Cost:**
  - **$0 licensing / $0 per-MAU** (open source). Only infrastructure cost is existing PostgreSQL/Redis (and optional email/SMS provider if magic link or OTP is added).
- **Operational:**
  - Self-hosted inside Next.js; no external auth vendor outage risk or lock-in.
  - Auth.js v5 is still evolving around Next.js 15 App Router edge/node nuances, though standard Node runtime route handlers are well-supported.
- **Integration Trade-offs:**
  - If launched with **Google OAuth** first (or Email + Google), there is **zero DLT delay**—developers can ship login in < 1 day.
  - Phone OTP can be added later as a custom Credentials/OTP provider once DLT templates are approved, without changing `AuthActor` or `requireAuth`.

---

### Option C: Clerk (Managed Auth SaaS)

- **How it works:** Managed SaaS handling sign-up/sign-in UI, Phone OTP, Google OAuth, and session JWTs via `@clerk/nextjs`.
- **Security:**
  - Managed brute-force protection, bot detection, device/session management, and pre-built UI components.
  - Uses Clerk-managed cookies/JWTs (`AUTH_SECRET` is less central; requires `CLERK_SECRET_KEY` and `NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY`).
- **Cost:**
  - Free up to 10,000 MAU; **$0.02/MAU** thereafter, plus **SMS OTP surcharges** for international/India SMS beyond included credits.
  - Predictable early cost, but scales linearly with B2C host signups.
- **Operational:**
  - Fastest turnkey UI + Phone OTP (Clerk handles SMS delivery in many regions, though Indian DLT rules still apply for custom sender IDs).
  - **Vendor lock-in & user sync:** Requires webhook sync (`user.created`, `user.updated`, `user.deleted`) or lazy-upsert into PostgreSQL `User` table so foreign keys (`events.user_id`, etc.) remain valid.
- **Integration Trade-offs:**
  - Adds external network dependency on Clerk JWKS/API and webhook eventual-consistency edge cases.

---

## 3. Comparison Matrix

| Criterion | Option A: Phone OTP (Custom) | Option B: NextAuth / Auth.js v5 | Option C: Clerk (SaaS) |
| :--- | :--- | :--- | :--- |
| **Security & Cookie Model** | Native `HttpOnly` cookie (`AUTH_SECRET`); must build OTP rate limits | Native `HttpOnly` cookie (`AUTH_SECRET`); built-in CSRF & OAuth | Managed JWT/cookies; requires webhook sync to Postgres `User` |
| **Cost at 1k / 50k MAU** | Pay-per-SMS only (~INR 0.20/OTP) | $0 SaaS fee (uses existing Postgres) | $0 at 1k MAU; ~$800+/mo at 50k MAU + SMS fees |
| **India DLT Dependency** | **High** (blocks launch if DLT not ready) | **None** for Google/Email; optional later for OTP | **Low-Medium** (Clerk-managed SMS or custom) |
| **Vendor Lock-in** | None | None | High (external user directory + SDK) |
| **Phase 1 Build Effort** | Medium (2–3 days + DLT wait) | Low-Medium (1 day for Google/Prisma adapter) | Low (< 1 day UI, + webhook sync) |
| **Fit with `AuthProvider`** | Direct | Direct (`auth()` -> `AuthActor`) | Direct (`auth()` -> `AuthActor` via mapped DB `userId`) |

---

## 4. Recommendation

**Recommended Path for Phase 1:** **Option B (NextAuth / Auth.js v5 with Prisma Adapter + Google OAuth)** as the immediate Phase 1 provider, with **Option A (Phone OTP)** layered in as a secondary/primary Indian mobile login once TRAI DLT templates are approved.

**Rationale:**
1. **Zero DLT Blocker:** Avoids stalling Phase 1 on 3–7 day Indian SMS DLT approvals while still delivering real, secure `HttpOnly` cookie sessions (`AUTH_SECRET`) and PostgreSQL `User` rows.
2. **Zero SaaS / MAU Cost:** Fits B2C event-host economics where many hosts may run only 1–2 events per year.
3. **Provider-Neutral Safety:** Because `src/modules/auth/` exposes `AuthProvider` and `requireAuth(req)`, switching between Auth.js, custom Phone OTP, or Clerk later requires implementing a single adapter without touching any domain service or route handler.

---

## 5. Approval Sign-Off

- [ ] **Approved Option:** `[ ] Option A (Phone OTP)` / `[ ] Option B (Auth.js v5)` / `[ ] Option C (Clerk)`
- [ ] **Approved By:** Kalpataru (Engineering Lead)
- [ ] **Notes / Constraints:** _Pending_
