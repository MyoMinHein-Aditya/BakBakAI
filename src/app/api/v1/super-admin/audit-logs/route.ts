import { ok, withApiHandler } from "@/lib/api-response";
import { getSuperAdminAuditLogs, requirePlatformSuperAdmin } from "@/modules/organizations";

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const url = new URL(request.url);
  const page = Number.parseInt(url.searchParams.get("page") ?? "1", 10);
  const pageSize = Number.parseInt(url.searchParams.get("pageSize") ?? "25", 10);
  return ok(
    await getSuperAdminAuditLogs({
      action: url.searchParams.get("action") ?? undefined,
      entityType: url.searchParams.get("entityType") ?? undefined,
      q: url.searchParams.get("q") ?? undefined,
      page: Number.isFinite(page) ? page : 1,
      pageSize: Number.isFinite(pageSize) ? pageSize : 25,
    })
  );
});
