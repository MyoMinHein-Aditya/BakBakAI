import { ok, withApiHandler } from "@/lib/api-response";
import { getSuperAdminOverview, requirePlatformSuperAdmin } from "@/modules/organizations";

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  const daysParam = Number.parseInt(url.searchParams.get("days") ?? "14", 10);
  return ok(
    await getSuperAdminOverview({
      days: Number.isFinite(daysParam) ? daysParam : 14,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    })
  );
});
