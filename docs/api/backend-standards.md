# BakBak.ai — Backend Architecture & API Standards

**Status:** Phase 0 Baseline (Aligned with `src/shared/`, `src/infrastructure/`, `src/config/env.ts`, `src/modules/`, and `docs/architecture.md`)
**Owner:** Backend Architecture (under Kalpataru, Engineering Lead)  
**Scope:** Next.js 15 App Router API routes (`src/app/api/v1/*`), domain modules (`src/modules/*`), shared utilities (`src/shared/*`), infrastructure (`src/infrastructure/*`), and background worker boundaries (`src/workers/*`).

> **Note on PRD Alignment:** `AGENTS.md`, `docs/requirements/BakBak-PRD-v1.md`, and `docs/requirements/7-Day-Execution-Timeline.md` are not present in the workspace. Any product-specific or PRD-dependent rules are explicitly marked `[UNVERIFIED - Awaiting PRD v1.0]`.

---

## 1. Backend Module Architecture

BakBak.ai follows a **Modular Monolith** architecture on Next.js 15 App Router (strict TypeScript: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `noFallthroughCasesInSwitch: true`), paired with an external Node.js/TypeScript worker pool (`src/workers/`) for durable background jobs.

### 1.1 Request Lifecycle & Layer Responsibilities

Every synchronous API request MUST flow strictly through the following layered pipeline:

```text
HTTP Request
  └─▶ Route Handler (src/app/api/v1/**/route.ts)
        ├─▶ 1. Request Context & Correlation (x-request-id / correlationId)
        ├─▶ 2. Zod Validation (src/shared/validation/validation.ts -> validateInput)
        ├─▶ 3. Auth / Tenant Guard (src/modules/auth -> actor userId)
        └─▶ 4. Service (src/modules/<domain>/<domain>.service.ts)
              ├─▶ Repository (src/modules/<domain>/<domain>.repository.ts -> Prisma/DB)
              └─▶ Adapter (src/modules/<domain>/<domain>.adapter.ts -> External APIs / Queues / Storage)
```

#### Layer Contracts

| Layer | Location | Allowed Dependencies | Responsibilities | Forbidden |
| :--- | :--- | :--- | :--- | :--- |
| **Route Handler** | `src/app/api/v1/**/route.ts` | `@/shared/*`, `@/infrastructure/*`, `@/modules/auth`, target module `service` & `schemas` | Extract request/headers/params, run `validateInput`, enforce Auth/Tenant guard, invoke Service, return `ok(...)` or `fail(error)`. | Business logic, direct Prisma queries, direct `process.env` reads, raw `NextResponse.json` bypassing `ok`/`fail`. |
| **Zod Validation** | `src/modules/<domain>/<domain>.schemas.ts` + `@/shared/validation/validation` | `zod`, `@/shared/validation/validation` | Define and parse `body`, `query`, and `params` schemas; produce typed DTOs. | Side effects, database calls, mutating input objects in-place. |
| **Auth / Tenant Guard** | `src/modules/auth/*` | HTTP-only session utilities, `@/shared/errors/errors` | Verify authenticated session, resolve `actor.userId`, enforce ownership/tenant scope, throw `UnauthorizedError` / `ForbiddenError`. | Trusting client-supplied `userId` or `ownerId` from body/query. |
| **Service** | `src/modules/<domain>/<domain>.service.ts` | Own Repository, own Adapters, other modules' public Service interfaces, `@/shared/*`, `@/infrastructure/*` | Orchestrate domain use cases, enforce business invariants, state transitions, and authorization checks; wrap multi-step DB writes in transactions. | Importing `NextRequest`/`NextResponse`, parsing HTTP headers/cookies directly. |
| **Repository** | `src/modules/<domain>/<domain>.repository.ts` | `@/infrastructure/database/*`, `@/shared/types/*` | Encapsulate all PostgreSQL reads/writes; always scope queries by `userId` / tenant key when accessing user-owned resources. | Business logic, calling external HTTP APIs, catching and swallowing DB errors silently. |
| **Adapter** | `src/modules/<domain>/<domain>.adapter.ts` | `@/config/env` (`getServerEnv()`), `@/shared/logging/logger`, external SDKs (Sarvam, Exotel, S3/R2/Blob, Redis/BullMQ) | Wrap third-party I/O behind clean domain interfaces; normalize external errors into `AppError` subclasses; propagate `correlationId`. | Direct Prisma access, containing core domain business rules. |

### 1.2 Domain Module Boundaries (`src/modules/`)

Current Phase 0 domain modules:
- `auth`, `users`, `events`, `guests`, `voices`, `campaigns`, `calls`, `telephony`, `ai-speech`, `rsvps`, `reports`, `compliance`, `webhooks`

Rules:
1. **No cross-module repository imports:** Module A MUST NOT import `moduleB.repository.ts`. Cross-module communication goes through Module B's public barrel (`@/modules/<domain>`) / Service layer.
2. **Configuration access:** All modules and adapters MUST read environment variables via `getServerEnv()` from `@/config/env` (never `process.env` directly).
3. **Webhook & Worker Parity:** Webhook handlers (`src/app/api/v1/webhooks/*`) and BullMQ workers (`src/workers/*`) invoke the same `Service` / `Adapter` layer as REST endpoints, substituting signature verification / job payload validation for interactive cookie auth.

---

## 2. API Versioning & Standard `ApiResponse<T>` Conventions

### 2.1 Versioning Strategy

- **Base Path:** All HTTP API endpoints MUST be mounted under `/api/v1/*` (e.g., `/api/v1/events`, `/api/v1/events/[eventId]/guests`).
- **Health Endpoints:** Infrastructure health checks (e.g., `/api/health` or `/api/v1/health`) `[UNVERIFIED - Awaiting PRD v1.0]`.
- **Breaking Changes:** Non-backward-compatible contract changes (removing fields, changing types, altering error codes) require a new major version prefix (`/api/v2/*`). Additive optional fields in `data` or `meta` are backward-compatible within `v1`.

### 2.2 Standard Response Envelope (`src/shared/types/common.ts` & `src/shared/api/api-response.ts`)

All API routes MUST return `NextResponse<ApiResponse<T>>` using `ok()` or `fail()` from `@/shared/api/api-response`:

```ts
export interface ApiSuccessResponse<T> {
  ok: true;
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiErrorResponse {
  ok: false;
  error: {
    code: string;
    message: string;
    details?: unknown;
  };
}

export type ApiResponse<T> = ApiSuccessResponse<T> | ApiErrorResponse;
```

- `200 OK`: Standard reads, updates, and synchronous actions.
- `201 Created`: Resource creation.
- `202 Accepted`: Asynchronous job/campaign enqueueing `[UNVERIFIED - Awaiting PRD v1.0]`.
- **Note:** Avoid `204 No Content` on JSON API routes unless explicitly required; prefer `ok({ deleted: true }, 200)` so clients always receive a valid `ApiResponse<T>` envelope.

---

## 3. Centralized Error Handling (`AppError` Hierarchy)

All expected operational errors MUST be thrown as `AppError` (or one of its subclasses) defined in `src/shared/errors/errors.ts`:

| Class | `code` | HTTP Status | Usage |
| :--- | :--- | :--- | :--- |
| `AppError` | custom `string` | default `500` | Base class for domain/infrastructure errors. |
| `ValidationError` | `"VALIDATION_ERROR"` | `400` | Zod schema validation failures, malformed query/body/params. |
| `UnauthorizedError` | `"UNAUTHORIZED"` | `401` | Missing, expired, or invalid session / webhook verification. |
| `ForbiddenError` | `"FORBIDDEN"` | `403` | Authenticated actor lacks ownership or permission for resource. |
| `NotFoundError` | `"NOT_FOUND"` | `404` | Target entity does not exist (or is outside actor's tenant scope). |
| `ConflictError` | `"CONFLICT"` | `409` | Duplicate resource, idempotency collision, invalid state transition. |
| `RateLimitError` | `"RATE_LIMITED"` | `429` | Per-user/IP/provider rate limit exceeded. |

- **Never return raw `Error` messages to clients:** Only `AppError.message` is serialized to the client; unhandled errors are masked behind `INTERNAL_ERROR`.
- **External Adapter Errors:** Adapters calling Sarvam AI, Exotel, or Object Storage MUST catch upstream HTTP/SDK errors, log sanitized diagnostic context (without secrets/PII), and throw a structured `AppError` (`502` / `503`).

---

## 4. Zod Validation Conventions

All external inputs MUST be validated with Zod (`zod ^3.24.1`) via `validateInput` (`src/shared/validation/validation.ts`):
1. **Co-location:** Place domain schemas in `src/modules/<domain>/<domain>.schemas.ts` and export inferred TypeScript types.
2. **Strict Objects:** Use `.strict()` where unexpected fields should be rejected; never spread raw `req.json()` into Prisma calls.
3. **Safe JSON Body Parsing:** Wrap `await request.json()` in `try/catch` so malformed JSON throws `ValidationError`.
4. **Domain Enums:** Reuse `CallStatus` and `RsvpStatus` from `@/shared/types/common`.

---

## 5. Authentication & Authorization Boundaries

- **HTTP-Only Cookies:** Interactive user sessions MUST use `HttpOnly`, `Secure` (in production), `SameSite=Lax` (or `Strict`) cookies signed/encrypted using `AUTH_SECRET` from `getServerEnv()`.
- **Auth Flow Details:** `[UNVERIFIED - Awaiting PRD v1.0]`.
- **Actor `userId` Enforcement:** Every protected Route Handler MUST derive `actor.userId` server-side via the Auth guard (`src/modules/auth`). Never trust client-supplied `userId` or `ownerId`. Every Repository query for user-owned resources MUST scope by `userId: actor.userId`.
- **Webhooks (`/api/v1/webhooks/*`):** Do not use user cookie sessions. MUST verify provider origin/credentials before parsing or processing payloads.

---

## 6. Structured JSON Logging & `x-request-id` / `correlationId` Propagation

- All server-side logging MUST use `logger` from `@/shared/logging/logger` (`debug`, `info`, `warn`, `error`)—never raw `console.log`.
- `src/shared/logging/logger.ts` automatically redacts sensitive/PII keys (`password`, `token`, `secret`, `authorization`, `apikey`, `api_key`, `phone`, `phonee164`, `transcript`).
- **Correlation:** Ingress Route Handlers read or generate `x-request-id` (`crypto.randomUUID()`), return it in response headers, and propagate `correlationId` through Services, BullMQ job payloads, Workers, and Adapters.
