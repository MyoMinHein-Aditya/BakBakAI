import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { resetAuthProvider, setAuthProvider, type AuthActor } from "@/modules/auth";
import {
  buildDashboardOverview,
  createPrismaReportsRepository,
  createReportsService,
  type RawOverviewEventRow,
  type ReportsRepository,
} from "@/modules/reports/reports.service";
import type { DashboardOverview } from "@/modules/reports/reports.types";

const mocks = vi.hoisted(() => ({
  eventFindMany: vi.fn(),
  callJobCount: vi.fn(),
}));

vi.mock("@/infrastructure/database/prisma", () => ({
  prisma: {
    event: {
      findMany: mocks.eventFindMany,
      count: vi.fn(),
    },
    callJob: {
      count: mocks.callJobCount,
    },
    guest: { count: vi.fn() },
    campaign: { count: vi.fn() },
    rsvp: { count: vi.fn() },
  },
}));

import { GET as getDashboardOverviewRoute } from "@/app/api/v1/dashboard/overview/route";

const ACTOR_A: AuthActor = { userId: "user_a", role: "host" };
const ACTOR_B: AuthActor = { userId: "user_b", role: "host" };

describe("Dashboard Overview Backend", () => {
  beforeEach(() => {
    mocks.eventFindMany.mockReset();
    mocks.callJobCount.mockReset();
  });

  afterEach(() => {
    resetAuthProvider();
    vi.restoreAllMocks();
  });

  it("returns empty overview state with all zeros when user has no events", () => {
    const overview = buildDashboardOverview([], 0, 0);

    expect(overview).toEqual({
      totalEvents: 0,
      totalGuests: 0,
      attending: 0,
      notAttending: 0,
      unclear: 0,
      unreachable: 0,
      pending: 0,
      completedCalls: 0,
      failedCalls: 0,
      events: [],
    });
  });

  it("aggregates unique guests across multiple events without double-counting call attempts", () => {
    const evt1Updated = new Date("2026-12-20T10:00:00.000Z");
    const evt1Starts = new Date("2027-01-15T12:00:00.000Z");
    const evt2Updated = new Date("2026-12-18T08:00:00.000Z");
    const evt2Starts = new Date("2027-02-10T18:00:00.000Z");

    const rows: RawOverviewEventRow[] = [
      {
        id: "evt_1",
        title: "Sharma Wedding",
        eventType: "wedding",
        startsAt: evt1Starts,
        status: "ACTIVE",
        updatedAt: evt1Updated,
        agent: { status: "PROVISIONED" },
        campaigns: [{ status: "ACTIVE" }],
        guests: [
          // Guest 1: CONFIRMED even though latest call job was FAILED (must count as attending, NOT unreachable)
          { id: "g_1", rsvp: { status: "CONFIRMED" }, callJobs: [{ status: "FAILED" }] },
          // Guest 2: DECLINED even though latest call job was NO_ANSWER (must count as notAttending, NOT unreachable)
          { id: "g_2", rsvp: { status: "DECLINED" }, callJobs: [{ status: "NO_ANSWER" }] },
          // Guest 3: UNCLEAR even though latest call job was BUSY (must count as unclear, NOT unreachable)
          { id: "g_3", rsvp: { status: "UNCLEAR" }, callJobs: [{ status: "BUSY" }] },
          // Guest 4: PENDING RSVP with latest call job FAILED -> unreachable
          { id: "g_4", rsvp: { status: "PENDING" }, callJobs: [{ status: "FAILED" }] },
          // Guest 5: No RSVP with latest call job NO_ANSWER -> unreachable
          { id: "g_5", rsvp: null, callJobs: [{ status: "NO_ANSWER" }] },
          // Guest 6: No RSVP and no call jobs -> pending
          { id: "g_6", rsvp: null, callJobs: [] },
          // Duplicate entry for g_1 simulating join duplication -> MUST NOT double count
          { id: "g_1", rsvp: { status: "CONFIRMED" }, callJobs: [{ status: "COMPLETED" }] },
        ],
      },
      {
        id: "evt_2",
        title: "Mehta Birthday",
        eventType: "birthday",
        startsAt: evt2Starts,
        status: "DRAFT",
        updatedAt: evt2Updated,
        agent: null,
        campaigns: [],
        guests: [
          // Guest 7: MAYBE RSVP with latest call job BUSY -> unreachable
          { id: "g_7", rsvp: { status: "MAYBE" }, callJobs: [{ status: "BUSY" }] },
          // Guest 8: PENDING RSVP with latest call job COMPLETED -> pending
          { id: "g_8", rsvp: { status: "PENDING" }, callJobs: [{ status: "COMPLETED" }] },
        ],
      },
    ];

    const overview = buildDashboardOverview(rows, 12, 5);

    expect(overview).toEqual({
      totalEvents: 2,
      totalGuests: 8,
      attending: 1,
      notAttending: 1,
      unclear: 1,
      unreachable: 3,
      pending: 2,
      completedCalls: 12,
      failedCalls: 5,
      events: [
        {
          id: "evt_1",
          title: "Sharma Wedding",
          eventType: "wedding",
          startsAt: evt1Starts.toISOString(),
          status: "ACTIVE",
          updatedAt: evt1Updated.toISOString(),
          totalGuests: 6,
          attending: 1,
          notAttending: 1,
          unclear: 1,
          unreachable: 2,
          pending: 1,
          campaignStatus: "ACTIVE",
          agentStatus: "PROVISIONED",
        },
        {
          id: "evt_2",
          title: "Mehta Birthday",
          eventType: "birthday",
          startsAt: evt2Starts.toISOString(),
          status: "DRAFT",
          updatedAt: evt2Updated.toISOString(),
          totalGuests: 2,
          attending: 0,
          notAttending: 0,
          unclear: 0,
          unreachable: 1,
          pending: 1,
          campaignStatus: null,
          agentStatus: "PENDING",
        },
      ],
    });
  });

  it("queries Prisma strictly scoped to actor.userId and non-deleted records ordered by updatedAt DESC", async () => {
    mocks.eventFindMany.mockResolvedValueOnce([]);
    mocks.callJobCount.mockResolvedValueOnce(4).mockResolvedValueOnce(1);

    const repo = createPrismaReportsRepository();
    const overview = await repo.getDashboardOverview!(ACTOR_A.userId);

    expect(overview.completedCalls).toBe(4);
    expect(overview.failedCalls).toBe(1);
    expect(overview.totalEvents).toBe(0);

    expect(mocks.eventFindMany).toHaveBeenCalledTimes(1);
    expect(mocks.eventFindMany).toHaveBeenCalledWith({
      where: { userId: ACTOR_A.userId, deletedAt: null },
      orderBy: { updatedAt: "desc" },
      select: {
        id: true,
        title: true,
        eventType: true,
        startsAt: true,
        status: true,
        updatedAt: true,
        agent: { select: { status: true } },
        campaigns: {
          where: { userId: ACTOR_A.userId },
          orderBy: { updatedAt: "desc" },
          take: 1,
          select: { status: true },
        },
        guests: {
          where: { userId: ACTOR_A.userId, deletedAt: null },
          select: {
            id: true,
            rsvp: { select: { status: true } },
            callJobs: {
              where: { userId: ACTOR_A.userId },
              orderBy: { updatedAt: "desc" },
              take: 1,
              select: { status: true },
            },
          },
        },
      },
    });

    expect(mocks.callJobCount).toHaveBeenNthCalledWith(1, {
      where: {
        userId: ACTOR_A.userId,
        status: "COMPLETED",
        event: { deletedAt: null },
      },
    });
    expect(mocks.callJobCount).toHaveBeenNthCalledWith(2, {
      where: {
        userId: ACTOR_A.userId,
        status: { in: ["FAILED", "BUSY", "NO_ANSWER"] },
        event: { deletedAt: null },
      },
    });
  });

  it("isolates dashboard overview strictly by actor.userId via service", async () => {
    const emptyOverview: DashboardOverview = {
      totalEvents: 0,
      totalGuests: 0,
      attending: 0,
      notAttending: 0,
      unclear: 0,
      unreachable: 0,
      pending: 0,
      completedCalls: 0,
      failedCalls: 0,
      events: [],
    };
    const userAOverview: DashboardOverview = {
      ...emptyOverview,
      totalEvents: 1,
      totalGuests: 3,
      attending: 2,
      pending: 1,
    };

    const getDashboardOverview = vi.fn(async (userId: string) =>
      userId === ACTOR_A.userId ? userAOverview : emptyOverview
    );

    const repo: ReportsRepository = {
      getDashboardSummary: vi.fn(),
      getDashboardOverview,
    };

    const service = createReportsService(repo);
    const resA = await service.getDashboardOverview(ACTOR_A);
    const resB = await service.getDashboardOverview(ACTOR_B);

    expect(getDashboardOverview).toHaveBeenNthCalledWith(1, ACTOR_A.userId);
    expect(getDashboardOverview).toHaveBeenNthCalledWith(2, ACTOR_B.userId);
    expect(resA.totalEvents).toBe(1);
    expect(resB.totalEvents).toBe(0);
  });

  it("rejects unauthenticated requests to GET /api/v1/dashboard/overview with 401", async () => {
    resetAuthProvider();

    const response = await getDashboardOverviewRoute(
      new NextRequest("http://localhost:3000/api/v1/dashboard/overview"),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(401);
  });

  it("returns 200 with overview payload for authenticated user", async () => {
    setAuthProvider({
      name: "test-auth",
      async authenticateRequest() {
        return ACTOR_A;
      },
    });

    mocks.eventFindMany.mockResolvedValueOnce([
      {
        id: "evt_api",
        title: "API Event",
        eventType: "corporate",
        startsAt: new Date("2027-03-01T10:00:00.000Z"),
        status: "ACTIVE",
        updatedAt: new Date("2026-12-22T10:00:00.000Z"),
        agent: { status: "PROVISIONED" },
        campaigns: [{ status: "SCHEDULED" }],
        guests: [{ id: "g_api_1", rsvp: { status: "CONFIRMED" }, callJobs: [] }],
      },
    ]);
    mocks.callJobCount.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    const response = await getDashboardOverviewRoute(
      new NextRequest("http://localhost:3000/api/v1/dashboard/overview"),
      { params: Promise.resolve({}) }
    );

    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: DashboardOverview };
    expect(body.data.totalEvents).toBe(1);
    expect(body.data.totalGuests).toBe(1);
    expect(body.data.attending).toBe(1);
    expect(body.data.pending).toBe(0);
    expect(body.data.events[0]?.campaignStatus).toBe("SCHEDULED");
    expect(body.data.events[0]?.agentStatus).toBe("PROVISIONED");
  });
});
