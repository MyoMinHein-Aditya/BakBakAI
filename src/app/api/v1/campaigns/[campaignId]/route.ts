import { ok, withApiHandler } from "@/lib/api-response";
import { ValidationError } from "@/lib/errors";
import { parseJsonBody } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import {
  createCampaignService,
  prismaCampaignRepository,
  updateCampaignSchema,
} from "@/modules/campaigns";

const campaignService = createCampaignService(prismaCampaignRepository);

function getCampaignId(params: { campaignId?: string }): string {
  const campaignId = params.campaignId?.trim();
  if (!campaignId) {
    throw new ValidationError("campaignId route parameter is required");
  }
  return campaignId;
}

export const GET = withApiHandler<{ campaignId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const campaignId = getCampaignId(await context.params);

  const campaign = await campaignService.getCampaignById(actor, campaignId);
  return ok(campaign);
});

export const PATCH = withApiHandler<{ campaignId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const campaignId = getCampaignId(await context.params);
  const body = await parseJsonBody(request, updateCampaignSchema);

  const updated = await campaignService.updateCampaign(actor, campaignId, body);
  return ok(updated);
});
