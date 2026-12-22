import type { CampaignStatus } from "@prisma/client";
import type { AuthActor } from "@/modules/auth";

export interface CampaignRecord {
  id: string;
  userId: string;
  eventId: string;
  voiceProfileId: string | null;
  name: string;
  scriptTemplate: string | null;
  status: CampaignStatus;
  scheduledAt: Date | null;
  startedAt: Date | null;
  completedAt: Date | null;
  maxAttempts: number;
  createdAt: Date;
  updatedAt: Date;
}

export interface CampaignEventRef {
  id: string;
  userId: string;
  status: string;
  deletedAt: Date | null;
}

export interface CampaignVoiceRef {
  id: string;
  userId: string | null;
  isPreset: boolean;
  isActive: boolean;
}

export interface CreateCampaignInput {
  eventId: string;
  voiceProfileId?: string | null;
  name: string;
  scriptTemplate?: string | null;
  scheduledAt?: Date | null;
  scheduledStartAt?: Date | null;
  maxAttempts?: number;
  maxRetries?: number;
}

export interface UpdateCampaignInput {
  voiceProfileId?: string | null;
  name?: string;
  scriptTemplate?: string | null;
  scheduledAt?: Date | null;
  scheduledStartAt?: Date | null;
  maxAttempts?: number;
  maxRetries?: number;
}

export interface ListCampaignsQuery {
  page: number;
  limit: number;
  eventId?: string;
  status?: CampaignStatus;
  search?: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

export interface CancelCampaignResult {
  campaign: CampaignRecord;
  cancelledJobsCount: number;
}

export interface CampaignRepository {
  findEventById(eventId: string): Promise<CampaignEventRef | null>;
  countEligibleGuests(eventId: string, userId: string): Promise<number>;
  findVoiceById(voiceId: string): Promise<CampaignVoiceRef | null>;
  listByUser(
    userId: string,
    query: ListCampaignsQuery
  ): Promise<{ items: CampaignRecord[]; total: number }>;
  findById(campaignId: string): Promise<CampaignRecord | null>;
  create(
    userId: string,
    data: {
      eventId: string;
      voiceProfileId: string | null;
      name: string;
      scriptTemplate: string | null;
      status: CampaignStatus;
      scheduledAt: Date | null;
      maxAttempts: number;
    }
  ): Promise<CampaignRecord>;
  updateById(
    campaignId: string,
    data: {
      voiceProfileId?: string | null;
      name?: string;
      scriptTemplate?: string | null;
      scheduledAt?: Date | null;
      maxAttempts?: number;
    }
  ): Promise<CampaignRecord>;
  updateStatusById(campaignId: string, status: CampaignStatus): Promise<CampaignRecord>;
  cancelCampaignAndQueuedJobs(campaignId: string): Promise<CancelCampaignResult>;
}

export interface CampaignService {
  listCampaigns(
    actor: AuthActor,
    query: ListCampaignsQuery
  ): Promise<PaginatedResult<CampaignRecord>>;
  getCampaignById(actor: AuthActor, campaignId: string): Promise<CampaignRecord>;
  createCampaign(actor: AuthActor, input: CreateCampaignInput): Promise<CampaignRecord>;
  updateCampaign(
    actor: AuthActor,
    campaignId: string,
    input: UpdateCampaignInput
  ): Promise<CampaignRecord>;
  pauseCampaign(actor: AuthActor, campaignId: string): Promise<CampaignRecord>;
  resumeCampaign(actor: AuthActor, campaignId: string): Promise<CampaignRecord>;
  cancelCampaign(actor: AuthActor, campaignId: string): Promise<CancelCampaignResult>;
}
