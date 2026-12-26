import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody } from "@/lib/validation";
import {
  controlCampaignBySuperAdmin,
  getSuperAdminCampaignControl,
  getSuperAdminServiceControl,
  requirePlatformSuperAdmin,
  updateOrganizationBySuperAdmin,
} from "@/modules/organizations";

const patchSchema = z.discriminatedUnion("target", [
  z.object({
    target: z.literal("campaign"),
    campaignId: z.string().trim().min(1),
    action: z.enum(["PAUSE", "RESUME"]),
    reason: z.string().trim().max(300).optional(),
  }),
  z.object({
    target: z.literal("organization"),
    organizationId: z.string().trim().min(1),
    serviceEnabled: z.boolean(),
    reason: z.string().trim().max(300).optional(),
  }),
]);

export const GET = withApiHandler(async (request) => {
  await requirePlatformSuperAdmin(request);
  const [serviceControl, campaignControl] = await Promise.all([
    getSuperAdminServiceControl(),
    getSuperAdminCampaignControl(),
  ]);
  return ok({
    ...serviceControl,
    campaigns: campaignControl.campaigns,
    organizations: campaignControl.organizations,
  });
});

export const PATCH = withApiHandler(async (request) => {
  const admin = await requirePlatformSuperAdmin(request);
  const body = await parseJsonBody(request, patchSchema);
  if (body.target === "campaign") {
    return ok(
      await controlCampaignBySuperAdmin(body.campaignId, body.action, admin, body.reason)
    );
  }
  return ok(
    await updateOrganizationBySuperAdmin(
      body.organizationId,
      { serviceEnabled: body.serviceEnabled, reason: body.reason },
      admin
    )
  );
});
