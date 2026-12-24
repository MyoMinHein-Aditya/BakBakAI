import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { ForbiddenError, NotFoundError } from "@/shared/errors/errors";
import { prisma } from "@/infrastructure/database/prisma";
import { validateInput } from "@/shared/validation/validation";
import { requireAuth } from "@/modules/auth";

export type AttendanceStatus =
  | "ATTENDING"
  | "NOT_ATTENDING"
  | "PENDING"
  | "UNCLEAR"
  | "UNREACHABLE";

const UNREACHABLE_CALL_STATUSES = new Set(["FAILED", "BUSY", "NO_ANSWER"]);

const querySchema = z.object({
  search: z.string().trim().max(100).optional(),
  status: z
    .enum(["ALL", "ATTENDING", "NOT_ATTENDING", "PENDING", "UNCLEAR", "UNREACHABLE"])
    .default("ALL"),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
});

function maskPhone(phoneE164: string): string {
  const digits = phoneE164.replace(/\s+/g, "");
  if (digits.length <= 6) return digits;
  const prefix = digits.slice(0, digits.length - 7);
  const last2 = digits.slice(-2);
  return `${prefix} •••••${last2}`;
}

function resolveAttendanceStatus(
  rsvpStatus: string | null | undefined,
  latestCallStatus: string | null | undefined
): AttendanceStatus {
  if (rsvpStatus === "CONFIRMED") return "ATTENDING";
  if (rsvpStatus === "DECLINED") return "NOT_ATTENDING";
  if (rsvpStatus === "UNCLEAR") return "UNCLEAR";
  if (latestCallStatus && UNREACHABLE_CALL_STATUSES.has(latestCallStatus)) {
    return "UNREACHABLE";
  }
  return "PENDING";
}

/**
 * Paginated, searchable, filterable Guest Responses endpoint for a single Event.
 * Strictly user-scoped. Intentionally omits full transcripts, execution IDs,
 * cost, duration, and provider metadata from the main UI response.
 */
export const GET = withApiHandler<{ eventId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { eventId } = await context.params;

  const event = await prisma.event.findFirst({
    where: { id: eventId, deletedAt: null },
    select: { id: true, userId: true },
  });
  if (!event) throw new NotFoundError("Event not found");
  if (event.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this event");
  }

  const sp = request.nextUrl.searchParams;
  const query = validateInput(querySchema, {
    search: sp.get("search") || undefined,
    status: sp.get("status") || "ALL",
    page: sp.get("page") || 1,
    limit: sp.get("limit") || 25,
  });

  const whereSearch = query.search
    ? {
        OR: [
          { name: { contains: query.search, mode: "insensitive" as const } },
          { phoneE164: { contains: query.search } },
        ],
      }
    : {};

  // Load matching guests for this event with only RSVP status + latest CallJob status.
  const guests = await prisma.guest.findMany({
    where: {
      eventId: event.id,
      userId: event.userId,
      deletedAt: null,
      ...whereSearch,
    },
    orderBy: [{ name: "asc" }, { createdAt: "asc" }],
    select: {
      id: true,
      name: true,
      phoneE164: true,
      rsvp: { select: { status: true } },
      callJobs: {
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { status: true },
      },
    },
  });

  const normalized = guests.map((g) => ({
    id: g.id,
    guestName: g.name || "Guest",
    phoneMasked: maskPhone(g.phoneE164),
    attendanceStatus: resolveAttendanceStatus(g.rsvp?.status, g.callJobs[0]?.status),
  }));

  const filtered =
    query.status === "ALL"
      ? normalized
      : normalized.filter((item) => item.attendanceStatus === query.status);

  const total = filtered.length;
  const totalPages = total === 0 ? 1 : Math.ceil(total / query.limit);
  const safePage = Math.min(query.page, totalPages);
  const start = (safePage - 1) * query.limit;
  const items = filtered.slice(start, start + query.limit);

  return ok(items, 200, {
    page: safePage,
    limit: query.limit,
    total,
    totalPages,
  });
});
