# BakBak.ai — Phase 1 Security & QA Report

**Owner:** AGENT 6 (Security & QA Engineer)  
**Scope:** Phase 1 foundation security review (`src/shared/logging/logger.ts`, `src/shared/errors/errors.ts`, `src/shared/api/api-response.ts`, `src/shared/validation/validation.ts`, `src/config/env.ts`) and independent Vitest unit/contract verification.

> [!IMPORTANT]
> **Legal & Regulatory Compliance Status — PENDING**  
> DPDP Act (2023), TRAI / DND / DLT regulations, Exotel KYC/CLI requirements, and AI-voice/recording disclosure legal verification are **PENDING**. Code-level checks and unit tests do **not** constitute legal or regulatory compliance. Production launch remains **BLOCKED** pending formal sign-off by qualified legal counsel and telephony/AI providers as stated in [security-and-qa.md](file:///d:/Coading%20World/Internship/BakBak.ai/docs/security/security-and-qa.md).

---

## 1. Security & QA Findings

### Critical
*No Critical defects identified within the inspected Phase 0/1 foundation utilities (`src/shared/*`, `src/infrastructure/*`, `src/config/env.ts`).*

*(Note: Domain-level controls—tenant isolation/IDOR, webhook origin/replay protection, and pre-dial opt-out/quiet-hours gates—cannot yet be verified because domain modules and route handlers are not yet covered by Layers 2–7 tests.)*

### High
1. **Partial PII/Secret Redaction Coverage on Compound Keys & Error Messages**
   - **Location:** [logger.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/shared/logging/logger.ts#L3-L18), [api-response.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/shared/api/api-response.ts#L36-L38)
   - **Observation:** `REDACTED_KEYS` performs an exact lowercase key match (`password`, `token`, `secret`, `authorization`, `apikey`, `api_key`, `phone`, `phonee164`, `transcript`). Compound keys such as `accessToken`, `refreshToken`, `guestPhone`, `rawTranscript`, `authSecret`, or `cookie` are not redacted. Additionally, `fail()` logs `errorMessage` for unhandled errors without scrubbing credentials/connection strings that may appear inside `Error.message`, and `writeLog()` does not scrub `message` strings.
   - **Recommendation:** Extend redaction to match sensitive key substrings/patterns (e.g., `*token*`, `*secret*`, `*password*`, `*phone*`, `*transcript*`, `*key*`, `cookie`) and sanitize connection-string credentials in `errorMessage` before logging.

### Medium
2. **`AUTH_SECRET` Minimum Length Below Security Baseline**
   - **Location:** [env.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/config/env.ts#L16)
   - **Observation:** `envSchema` enforces `AUTH_SECRET` with `.min(16, ...)`, whereas [security-and-qa.md](file:///d:/Coading%20World/Internship/BakBak.ai/docs/security/security-and-qa.md#L24) requires `AUTH_SECRET >= 32 bytes`.
   - **Recommendation:** Increase `AUTH_SECRET` minimum length in `envSchema` to `32` characters (or 32+ bytes).

3. **Nested Array Handling & Missing `LOG_LEVEL` Filtering in Logger**
   - **Location:** [logger.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/shared/logging/logger.ts#L19-L37), [logger.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/shared/logging/logger.ts#L39-L55)
   - **Observation:**
     - `redactValue()` handles top-level arrays via `value.map((item) => redactObject(item))`, but `redactObject()` constructs a plain `{}` object via `Object.entries()`, so nested arrays inside arrays (e.g., `[[{ token: "x" }]]`) are coerced into index-keyed objects (`{ "0": ... }`).
     - `writeLog()` does not filter against `LOG_LEVEL` from [env.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/config/env.ts#L7), causing `logger.debug()` to emit logs even when `LOG_LEVEL` is `"info"`, `"warn"`, or `"error"`.
   - **Recommendation:** Handle `Array.isArray(input)` inside `redactObject()` by recursively mapping elements, and gate `writeLog()` on configured `LOG_LEVEL`.

### Low
4. **Caller-Dependent `.strict()` Schema Enforcement**
   - **Location:** [validation.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/shared/validation/validation.ts#L8-L17)
   - **Observation:** `validateInput()` executes `schema.safeParse(input)` as provided. Enforcement against unexpected/mass-assignment fields depends on every route/service schema explicitly using `.strict()`.
   - **Recommendation:** Ensure all API request Zod schemas use `.strict()` and add a lint/review check for new route schemas.

5. **`AppError.details` Exposed in Error Envelope**
   - **Location:** [api-response.ts](file:///d:/Coading%20World/Internship/BakBak.ai/src/shared/api/api-response.ts#L22-L34)
   - **Observation:** `fail()` serializes `error.details` directly into `ApiErrorResponse` for any `AppError` subclass. While appropriate for Zod `flatten()` field errors on `400`, callers must never attach sensitive data or stack traces to `AppError.details`.
   - **Recommendation:** Document and enforce via code review that `AppError.details` only carries safe, user-facing metadata.

---

## 2. Phase 1 QA Coverage Summary

### Executed Test Suites
Command: `npx vitest run tests/logger-redaction.test.ts tests/api-contract.test.ts`

| Test File | Tests | Status | Verified Behavior |
|---|---:|---|---|
| [logger-redaction.test.ts](file:///d:/Coading%20World/Internship/BakBak.ai/tests/logger-redaction.test.ts) | 4 | Passed | Valid JSON log format (`timestamp`, `level`, `message`, optional `context`), console method routing (`debug`/`info`/`warn`/`error`), case-insensitive redaction of `password`, `token`, `secret`, `authorization`, `apikey`/`api_key`, `phone`, `phoneE164`, `transcript` across top-level, nested objects, and arrays of objects. |
| [api-contract.test.ts](file:///d:/Coading%20World/Internship/BakBak.ai/tests/api-contract.test.ts) | 11 | Passed | `ok()` envelope (`{ ok: true, data, meta? }`) with default 200 and custom status/meta; `fail()` mapping for `ValidationError` (400), `UnauthorizedError` (401), `ForbiddenError` (403), `NotFoundError` (404), `ConflictError` (409), `RateLimitError` (429), custom `AppError` (422); masking of unknown `Error` and non-`Error` throws as `INTERNAL_ERROR` (500) without leaking internal details. |
| **Total (Phase 1 Security/QA)** | **15** | **Passed** | **15 / 15 passed** |

### 9-Layer QA Readiness Matrix (from [security-and-qa.md](file:///d:/Coading%20World/Internship/BakBak.ai/docs/security/security-and-qa.md#L40-L53))

| Layer | Status | Notes |
|---|---|---|
| 1. Unit Tests | **Partial** | `foundation.test.ts`, `logger-redaction.test.ts`, and `api-contract.test.ts` implemented; E.164, quiet-hours, and domain state-machine unit tests pending module implementation. |
| 2. API / Integration Tests | **Pending** | Route handlers & Prisma services not yet tested. |
| 3. Authorization / IDOR Tests | **Pending** | Cross-tenant isolation matrix (`User A` vs `User B`) required before release. |
| 4. Webhook Tests | **Pending** | Provider authenticity & `WebhookEvent` replay/out-of-order tests required. |
| 5. Queue / Worker Tests | **Pending** | BullMQ fan-out, pre-dial opt-out/quiet-hours gate, Redis semaphore tests required. |
| 6. Failure Recovery Tests | **Pending** | 5xx/429 backoff, Redis lock expiry, DLQ routing tests required. |
| 7. E2E Tests | **Pending** | Playwright end-to-end flow required. |
| 8. Regression Tests | **Partial** | API contract and logger redaction tests established for CI regression. |
| 9. Controlled Load Tests | **Pending** | Staging k6/Artillery load tests required before production. |
