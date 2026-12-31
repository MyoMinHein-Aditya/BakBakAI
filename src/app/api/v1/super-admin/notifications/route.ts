import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import { requirePlatformSuperAdmin } from "@/modules/organizations";
import {
  listAdminNotifications,
  markNotificationRead,
} from "@/modules/organizations/cost-accounting.service";

const patchSchema = z.object({
  id: z.string().trim().min(1),
});

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const items = await listAdminNotifications();
  return ok({
    unreadCount: items.filter((i) => !i.isRead).length,
    items,
  });
});

export const PATCH = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, patchSchema);
  await markNotificationRead(body.id);
  return ok({ updated: true });
});
