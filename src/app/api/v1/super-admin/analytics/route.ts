import { ok, withApiHandler } from "@/lib/api-response";
import { getSuperAdminUsageAnalytics, requirePlatformSuperAdmin } from "@/modules/organizations";

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  return ok(
    await getSuperAdminUsageAnalytics({
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
      organizationId: url.searchParams.get("organizationId") ?? undefined,
    })
  );
});
