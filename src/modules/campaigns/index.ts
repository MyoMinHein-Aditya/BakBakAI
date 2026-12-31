export const CAMPAIGNS_MODULE = "campaigns" as const;

export type {
  CampaignEventRef,
  CampaignRecord,
  CampaignRepository,
  CampaignService,
  CampaignVoiceRef,
  CancelCampaignResult,
  CreateCampaignInput,
  ListCampaignsQuery,
  PaginatedResult,
  PaginationMeta,
  UpdateCampaignInput,
} from "@/modules/campaigns/campaigns.types";

export {
  createCampaignSchema,
  listCampaignsQuerySchema,
  updateCampaignSchema,
} from "@/modules/campaigns/campaigns.schemas";

export {
  PrismaCampaignRepository,
  prismaCampaignRepository,
} from "@/modules/campaigns/campaigns.repository";

export { createCampaignService } from "@/modules/campaigns/campaigns.service";
