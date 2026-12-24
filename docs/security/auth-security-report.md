# BakBak.ai — Auth.js v5 Security & QA Report

## 1. Scope & Inspected Components

This report summarizes the security verification and automated QA test results for the BakBak.ai Phase 1 Continuation Auth.js v5 Foundation (`next-auth@5.0.0-beta.32`, `@auth/prisma-adapter@2.11.3`, `prisma@7.10.1`).

Inspected files:
- `src/modules/auth/auth.types.ts` — `AuthProvider`, `AuthActor`, `AuthRole`, `mapPrismaRoleToAuthRole`
- `src/modules/auth/auth.guard.ts` — `requireAuth`, `getOptionalAuth`, `setAuthProvider`, `resetAuthProvider`
- `src/modules/auth/auth.config.ts` — `buildAuthConfig`, Google OAuth provider, secure cookie configuration, `handlers`, `auth`, `signIn`, `signOut`
- `src/modules/auth/authjs.provider.ts` — `AuthJsAuthProvider`, `extractSessionToken`, `revokeSessionByToken`, `SESSION_COOKIE_NAMES`
- `src/modules/auth/index.ts` — active provider registration & module exports
- `src/modules/users/users.types.ts`, `src/modules/users/users.service.ts`, `src/modules/users/users.repository.ts`, `src/modules/users/users.schemas.ts`, `src/modules/users/index.ts` — `createUserService`, `PrismaUserRepository`
- `src/app/api/auth/[...nextauth]/route.ts` — Auth.js `GET` / `POST` route handlers
- `src/app/api/v1/auth/me/route.ts` — `GET /api/v1/auth/me`
- `src/app/api/v1/auth/logout/route.ts` — `POST /api/v1/auth/logout`
- `src/app/api/v1/health/route.ts` — `GET /api/v1/health`
- `src/config/env.ts` — `envSchema`, `parseEnv`, `getServerEnv`
- `prisma/schema.prisma` — `UserRole`, `User`, `Account`, `Session`, `VerificationToken`

## 2. Security Verification Summary

| Control | Implementation Status | Verification Notes |
| --- | --- | --- |
| **PostgreSQL Database Sessions** | Verified | `buildAuthConfig()` sets `session: { strategy: "database", maxAge: 2592000, updateAge: 86400 }` with `PrismaAdapter(prisma)`. `AuthJsAuthProvider` validates session tokens against `prisma.session.findUnique` and maps `User.id` + `User.role` (`HOST` -> `"host"`, `ADMIN` -> `"admin"`) to `AuthActor { userId, role }`. |
| **Google OAuth Provider Config** | Verified | `buildAuthConfig()` configures `Google({ clientId: env.AUTH_GOOGLE_ID ?? "", clientSecret: env.AUTH_GOOGLE_SECRET ?? "" })` using server-only environment variables. |
| **Secure Cookie Attributes** | Verified | `buildAuthConfig()` sets `useSecureCookies: isProduction` and `cookies.sessionToken` (`__Secure-authjs.session-token` in production, `authjs.session-token` otherwise) with `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, `secure: isProduction`, and `maxAge: 30 * 24 * 60 * 60`. |
| **Logout & DB Session Revocation** | Verified | `POST /api/v1/auth/logout` extracts the session token, revokes the PostgreSQL `Session` row via `revokeSessionByToken(token)` (`prisma.session.deleteMany`), and clears all `SESSION_COOKIE_NAMES` (`maxAge: 0`, `expires: new Date(0)`, `httpOnly: true`, `sameSite: "lax"`, `path: "/"`, `secure` for `__Secure-*`). Idempotent when no cookie is present. |
| **Fail-Closed `requireAuth`** | Verified | `UnconfiguredAuthProvider` and `AuthJsAuthProvider` both return `null` when no valid session exists. `requireAuth(request)` throws `UnauthorizedError` (`401`). Deleted sessions and soft-deleted users (`deletedAt !== null`) fail closed with `401`. |
| **Session Expiry** | Verified | `AuthJsAuthProvider.authenticateRequest` rejects any session where `session.expires.getTime() <= Date.now()`, returning `null` (`401`). |
| **Malformed / Missing Auth** | Verified | Missing `Cookie` header, empty cookie values, malformed percent-encoding (`decodeURIComponent` failure), and `Authorization: Bearer ...` headers without a session cookie all return `null` (`401`) without querying the database. |
| **Account Linking & Schema Integrity** | Verified (Schema) | `prisma/schema.prisma` defines `Account` with `@@unique([provider, providerAccountId])` and `userId` FK to `User.id` (`onDelete: Cascade`), and `Session.sessionToken @unique` with `onDelete: Cascade`. |
| **Cross-User Isolation (`403`)** | Verified | `UserService.getUserById(actor, targetUserId)` and `PrismaUserRepository.findById(actor, targetUserId)` throw `ForbiddenError` (`403`) when `actor.userId !== targetUserId && actor.role !== "admin"`. `PrismaUserRepository` rejects before issuing any DB query. |
| **Secret Isolation** | Verified | `AUTH_SECRET` (min 32 chars) and `AUTH_GOOGLE_SECRET` are server-only in `envSchema` (no `NEXT_PUBLIC_` prefix). `buildAuthConfig().callbacks.session` returns only `{ id, role, email, name, image }` (never OAuth tokens or secrets). `GET /api/v1/auth/me` returns only `{ userId, role, email, name }`. `logger` redacts `secret`, `token`, `cookie`, and `authorization`. |
| **Readiness Health Endpoint** | Verified (Code Review) | `GET /api/v1/health` runs `prisma.$queryRaw\`SELECT 1\`` and `pingRedis()` in parallel, returning `200` (`status: "ok"`) when both succeed or `503` (`status: "degraded"`) when either fails, logging only `errorName` without leaking connection strings. |

### Observations & Hardening Notes
1. **Vitest + `next-auth` ESM resolution**: Importing `next-auth@5.0.0-beta.32` directly in Vitest without `server.deps.inline: ["next-auth"]` triggers a Node ESM error on `next-auth/lib/env.js` importing `"next/server"` without `.js`. In `tests/auth-js-security.test.ts`, `next-auth`, `next-auth/providers/google`, and `@/infrastructure/database/prisma` are mocked so `buildAuthConfig()` and route handlers can be unit-tested cleanly without modifying `vitest.config.ts`.
2. **Logger key coverage**: `src/shared/logging/logger.ts` redacts `secret`, `token`, `cookie`, and `authorization`, but does not list `auth_secret` or `auth_google_secret` explicitly in `REDACTED_KEYS`. Avoid passing raw env objects to `logger`.
3. **Production Prisma caching (`src/infrastructure/database/prisma.ts`)**: Per architectural review, `getPrisma()` only caches `globalForPrisma.prisma` when `NODE_ENV !== "production"`, which would instantiate a new `PrismaPg` pool per property access in production. Fix before production deployment.
4. **Optional Google OAuth env vars**: `AUTH_GOOGLE_ID` and `AUTH_GOOGLE_SECRET` are `.optional()` in `src/config/env.ts` with `""` fallback in `auth.config.ts`. Ensure both are set in deployment environments.

## 3. Automated Test Results

Test suite: `tests/auth-js-security.test.ts` (mocked PostgreSQL session store & `UserRepository` / `PrismaClient`; live DB & Google OAuth not connected):
- **24 / 24 tests passed** covering:
  1. Login (`HOST` and `ADMIN` PostgreSQL sessions -> `AuthActor`, `GET /api/v1/auth/me` `200`).
  2. Logout (deleted session and soft-deleted user -> `401`; `POST /api/v1/auth/logout` revokes DB session via `prisma.session.deleteMany` and clears all `SESSION_COOKIE_NAMES` with `Max-Age=0`, `HttpOnly`, `SameSite=Lax`, and `Secure` for `__Secure-*`; idempotent when no cookie is present; `revokeSessionByToken` empty/missing/deleted cases).
  3. Session expiry (`expires < now` and `expires === now` boundary -> `401`).
  4. Unauthorized access (missing cookie, malformed percent-encoding, Bearer header without cookie, empty cookie token -> `401`).
  5. Account linking (`prisma/schema.prisma` `@@unique([provider, providerAccountId])`, `User.id` FK, `PrismaAdapter` config).
  6. Cross-user access (`UserService.getUserById` and `PrismaUserRepository.findById` -> `ForbiddenError` `403`).
  7. Secret isolation (`envSchema`, `callbacks.session`, `/api/v1/auth/me`, `logger` redaction).
  8. Google OAuth provider & secure cookie configuration (`Google` provider `clientId`/`clientSecret`, `useSecureCookies`, `httpOnly`, `sameSite: "lax"`, `path: "/"`, `maxAge`, `updateAge`, and `__Secure-authjs.session-token` in `production`).

Command outputs:
- `npx vitest run tests/auth-js-security.test.ts`: **1 passed (24 tests)**
- `npx tsc --noEmit`: **Passed (exit 0)**

## 4. Pending Live-DB & Google OAuth Integration Checks

Before production release, execute the following integration checks against a live PostgreSQL instance (note: resolve any host port `5432` conflict with Docker `bakbak-postgres` and apply `20261222105001_init` via `npx prisma migrate deploy`) and Google OAuth credentials:
1. **Google OAuth End-to-End Sign-In**: Verify `/api/auth/signin/google` -> `/api/auth/callback/google` creates `User` + `Account` + `Session` rows in PostgreSQL and sets the `authjs.session-token` (`__Secure-authjs.session-token` in HTTPS) cookie with `HttpOnly` and `SameSite=Lax`.
2. **Live Session & Logout Flow**: Verify `GET /api/v1/auth/me` returns `200` with the PostgreSQL `User.id` after OAuth sign-in, and returns `401` after `POST /api/v1/auth/logout` deletes the `sessions` row and clears cookies.
3. **Live Account Linking & Uniqueness**: Verify repeated Google sign-ins reuse the same `User.id` and that duplicate `(provider, providerAccountId)` inserts are rejected at the PostgreSQL constraint level.
