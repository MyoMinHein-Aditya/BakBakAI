import { ok, withApiHandler } from "@/lib/api-response";
import { getSuperAdminMonitoring, requirePlatformSuperAdmin } from "@/modules/organizations";

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  return ok(
    await getSuperAdminMonitoring({
      severity: url.searchParams.get("severity") ?? undefined,
      module: url.searchParams.get("module") ?? undefined,
      from: url.searchParams.get("from") ?? undefined,
      to: url.searchParams.get("to") ?? undefined,
    })
  );
});
