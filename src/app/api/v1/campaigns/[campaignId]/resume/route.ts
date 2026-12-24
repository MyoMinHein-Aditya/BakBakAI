import { ok, withApiHandler } from "@/shared/api/api-response";
import { ValidationError } from "@/shared/errors/errors";
import { requireAuth } from "@/modules/auth";
import { createCampaignService, prismaCampaignRepository } from "@/modules/campaigns";

const campaignService = createCampaignService(prismaCampaignRepository);

export const POST = withApiHandler<{ campaignId: string }>(async (request, context) => {
  const actor = await requireAuth(request);
  const { campaignId } = await context.params;
  if (!campaignId?.trim()) {
    throw new ValidationError("campaignId route parameter is required");
  }

  const campaign = await campaignService.resumeCampaign(actor, campaignId.trim());
  return ok(campaign);
});
