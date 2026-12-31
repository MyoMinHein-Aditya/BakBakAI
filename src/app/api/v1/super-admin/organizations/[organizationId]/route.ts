import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import {
  getOrganizationDetailForSuperAdmin,
  requirePlatformSuperAdmin,
  updateOrganizationBySuperAdmin,
} from "@/modules/organizations";

const updateOrgSchema = z.object({
  name: z.string().trim().min(2).max(120).optional(),
  status: z.enum(["ACTIVE", "INACTIVE", "SUSPENDED"]).optional(),
  billingStatus: z.enum(["TRIAL", "PAID", "PENDING", "OVERDUE", "PAUSED"]).optional(),
  serviceEnabled: z.boolean().optional(),
  testModeEnabled: z.boolean().optional(),
  testCallLimit: z.number().int().min(1).max(5).optional(),
  reason: z.string().trim().max(300).optional(),
});

export const GET = withApiHandler(async (request, { params }) => {
  const admin = await requirePlatformSuperAdmin(request);
  const { organizationId } = await params;
  return ok(await getOrganizationDetailForSuperAdmin(String(organizationId), admin));
});

export const PATCH = withApiHandler(async (request, { params }) => {
  const admin = await requirePlatformSuperAdmin(request);
  const { organizationId } = await params;
  const body = await parseJsonBody(request, updateOrgSchema);
  return ok(await updateOrganizationBySuperAdmin(String(organizationId), body, admin));
});

export const DELETE = withApiHandler(async (request, { params }) => {
  const admin = await requirePlatformSuperAdmin(request);
  const { organizationId } = await params;
  return ok(await updateOrganizationBySuperAdmin(String(organizationId), { delete: true }, admin));
});
