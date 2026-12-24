import { ok, withApiHandler } from "@/shared/api/api-response";
import { parseJsonBody, validateInput } from "@/shared/validation/validation";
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
  const queryObj: Record<string, string> = {};
  for (const [key, value] of request.nextUrl.searchParams.entries()) {
    if (value.trim().length > 0) {
      queryObj[key] = value;
    }
  }
  const query = validateInput(listCampaignsQuerySchema, queryObj);

  const result = await campaignService.listCampaigns(actor, query);
  return ok(result.items, 200, { ...result.meta });
});

export const POST = withApiHandler(async (request) => {
  const actor = await requireAuth(request);
  const body = await parseJsonBody(request, createCampaignSchema);

  const campaign = await campaignService.createCampaign(actor, body);
  return ok(campaign, 201);
});
