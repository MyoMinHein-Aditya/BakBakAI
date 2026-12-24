import { ok, withApiHandler } from "@/lib/api-response";
import { parseJsonBody, validateInput } from "@/lib/validation";
import { requireAuth } from "@/modules/auth";
import {
  createCampaignSchema,
  createCampaignService,
  listCampaignsQuerySchema,
  prismaCampaignRepository,
} from "@/modules/campaigns";

const campaignService = createCampaignService(prismaCampaignRepository);

export const GET = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const query = validateInput(
    listCampaignsQuerySchema,
    Object.fromEntries(request.nextUrl.searchParams.entries())
  );

  const result = await campaignService.listCampaigns(actor, query);
  return ok(result.items, 200, { ...result.meta });
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, createCampaignSchema);

  const campaign = await campaignService.createCampaign(actor, body);
  return ok(campaign, 201);
});
