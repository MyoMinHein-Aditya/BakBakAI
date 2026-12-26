import { ok, withApiHandler } from "@/lib/api-response";
import {
  accessOrganizationWorkspaceForSuperAdmin,
  requirePlatformSuperAdmin,
} from "@/modules/organizations";

export const POST = withApiHandler(async (request, { params }) => {
  const admin = await requirePlatformSuperAdmin(request);
  const { organizationId } = await params;
  return ok(await accessOrganizationWorkspaceForSuperAdmin(String(organizationId), admin));
});
