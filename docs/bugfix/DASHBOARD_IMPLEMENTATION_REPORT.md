# Dashboard Overview Backend Implementation Report

## Summary

Implemented the customer dashboard overview backend (`GET /api/v1/dashboard/overview`) backed by real PostgreSQL queries strictly scoped to `actor.userId`, while keeping the existing `GET /api/v1/dashboard/summary` endpoint 100% backward-compatible.

## Owned Files Modified / Created

1. `src/modules/reports/reports.types.ts`
   - Added `DashboardOverviewEvent` and `DashboardOverview` types.
   - Kept `DashboardSummary` unchanged.
2. `src/modules/reports/reports.service.ts`
   - Added pure aggregation helper `buildDashboardOverview(eventRows, completedCalls, failedCalls)` and exported `RawOverviewEventRow`.
   - Added optional `getDashboardOverview?(userId: string): Promise<DashboardOverview>` on `ReportsRepository` (preserves backward compatibility with existing mock repositories such as `tests/calls-rsvps-dashboard.test.ts`).
   - Implemented `getDashboardOverview` in `createPrismaReportsRepository()` using 3 parallel Prisma queries scoped to `userId` and non-deleted records (`deletedAt: null`).
   - Added `getDashboardOverview(actor: AuthActor): Promise<DashboardOverview>` on `ReportsService` and `createReportsService()`.
   - Kept `getDashboardSummary` unchanged.
3. `src/app/api/v1/dashboard/overview/route.ts` *(new)*
   - Protected by `requireAuth(request)` via `withApiHandler`.
   - Returns `ok(overview, 200)`.
4. `tests/dashboard-overview.test.ts` *(new)*
   - Verifies empty state, unique-guest aggregation with zero double-counting across multiple call attempts, RSVP-over-call precedence (`CONFIRMED` / `DECLINED` / `UNCLEAR` vs `unreachable`), strict `actor.userId` scoping in Prisma queries and service layer, and API route auth/response (`401` unauthenticated, `200` authenticated).

## Aggregation Rules

Across all non-deleted events owned by `actor.userId` (`where: { userId, deletedAt: null }`), ordered by `updatedAt DESC`:

- `totalEvents`: count of non-deleted events owned by `actor.userId`.
- `totalGuests`: unique non-deleted `Guest` rows (deduplicated per event via `Set<string>` of `guest.id`).
- Mutually exclusive per-guest bucketing (evaluated once per unique guest):
  1. `rsvp.status === "CONFIRMED"` → `attending`
  2. `rsvp.status === "DECLINED"` → `notAttending`
  3. `rsvp.status === "UNCLEAR"` → `unclear`
  4. Latest `CallJob.status` (ordered by `updatedAt DESC`, `take: 1`) in `["FAILED", "BUSY", "NO_ANSWER"]` → `unreachable`
  5. Otherwise → `pending`
- `pending`: computed as `Math.max(0, totalGuests - attending - notAttending - unclear - unreachable)` (both per-event and aggregate).
- `completedCalls`: count of `CallJob` rows with `status: "COMPLETED"` scoped to `userId` and `event: { deletedAt: null }`.
- `failedCalls`: count of `CallJob` rows with `status in ["FAILED", "BUSY", "NO_ANSWER"]` scoped to `userId` and `event: { deletedAt: null }`.
- Per-event fields: `id`, `title`, `eventType`, `startsAt` (ISO string), `status`, `updatedAt` (ISO string), `totalGuests`, `attending`, `notAttending`, `pending`, `unclear`, `unreachable`, `campaignStatus` (latest campaign status or `null`), `agentStatus` (`event.agent?.status ?? "PENDING"`).

## Verification

- `npx vitest run tests/dashboard-overview.test.ts tests/calls-rsvps-dashboard.test.ts`:
  - `tests/dashboard-overview.test.ts`: 6/6 passed
  - `tests/calls-rsvps-dashboard.test.ts`: 6/6 passed (backward compatibility confirmed)
- `npm run typecheck` (`tsc --noEmit`): passed with 0 errors.

## Out-of-Scope / Unchanged

- `prisma/schema.prisma`, `public/*`, `src/modules/auth/*`, `src/modules/reports/index.ts`, `tests/calls-rsvps-dashboard.test.ts`, and Sarvam files were not modified.
