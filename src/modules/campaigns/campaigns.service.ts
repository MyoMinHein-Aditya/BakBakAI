import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  UnauthorizedError,
  ValidationError,
} from "@/lib/errors";
import type { AuthActor } from "@/modules/auth";
import { assertCanCreateOrLaunchCampaign } from "@/modules/wallet/trial";
import type {
  CampaignRecord,
  CampaignRepository,
  CampaignService,
  CancelCampaignResult,
  CreateCampaignInput,
  ListCampaignsQuery,
  PaginatedResult,
  UpdateCampaignInput,
} from "@/modules/campaigns/campaigns.types";

function assertActorUserId(actor: AuthActor): string {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  return actor.userId;
}

function assertCampaignOwnership(actor: AuthActor, campaign: CampaignRecord): void {
  if (campaign.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this campaign");
  }
}

async function assertVoiceProfileAccessible(
  repository: CampaignRepository,
  actor: AuthActor,
  voiceProfileId: string
): Promise<void> {
  const voice = await repository.findVoiceById(voiceProfileId);
  if (!voice) {
    throw new NotFoundError("Voice profile not found");
  }
  if (!voice.isPreset && voice.userId !== null && voice.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to use this voice profile");
  }
}

/**
 * Creates a CampaignService enforcing ownership, voice access, guest eligibility, and lifecycle rules.
 */
export function createCampaignService(repository: CampaignRepository): CampaignService {
  return {
    async listCampaigns(
      actor: AuthActor,
      query: ListCampaignsQuery
    ): Promise<PaginatedResult<CampaignRecord>> {
      const userId = assertActorUserId(actor);
      const { items, total } = await repository.listByUser(userId, query);
      const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

      return {
        items,
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages,
        },
      };
    },

    async getCampaignById(actor: AuthActor, campaignId: string): Promise<CampaignRecord> {
      assertActorUserId(actor);
      const campaign = await repository.findById(campaignId);
      if (!campaign) {
        throw new NotFoundError("Campaign not found");
      }
      assertCampaignOwnership(actor, campaign);
      return campaign;
    },

    async createCampaign(
      actor: AuthActor,
      input: CreateCampaignInput
    ): Promise<CampaignRecord> {
      const userId = assertActorUserId(actor);

      const event = await repository.findEventById(input.eventId);
      if (!event) {
        throw new NotFoundError("Event not found");
      }
      if (event.userId !== userId && actor.role !== "admin") {
        throw new ForbiddenError("You do not have permission to create a campaign for this event");
      }
      if (event.status === "ARCHIVED") {
        throw new ValidationError("Cannot create a campaign for an archived event");
      }

      const voiceProfileId = input.voiceProfileId ?? null;
      if (voiceProfileId) {
        await assertVoiceProfileAccessible(repository, actor, voiceProfileId);
      }

      const eligibleGuests = await repository.countEligibleGuests(event.id, event.userId);
      if (eligibleGuests <= 0) {
        throw new ValidationError("Event must have at least one eligible guest");
      }
      await assertCanCreateOrLaunchCampaign(actor, { eligibleGuestCount: eligibleGuests });

      const scheduledAt = input.scheduledAt ?? input.scheduledStartAt ?? null;
      const maxAttempts = input.maxAttempts ?? input.maxRetries ?? 3;
      const initialStatus = scheduledAt ? "SCHEDULED" : "DRAFT";

      return repository.create(userId, {
        eventId: event.id,
        voiceProfileId,
        name: input.name,
        scriptTemplate: input.scriptTemplate ?? null,
        status: initialStatus,
        scheduledAt,
        maxAttempts,
      });
    },

    async updateCampaign(
      actor: AuthActor,
      campaignId: string,
      input: UpdateCampaignInput
    ): Promise<CampaignRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(campaignId);
      if (!existing) {
        throw new NotFoundError("Campaign not found");
      }
      assertCampaignOwnership(actor, existing);

      if (existing.status !== "DRAFT" && existing.status !== "PAUSED") {
        throw new ConflictError(
          `Campaign cannot be updated while in ${existing.status} status; allowed statuses are DRAFT or PAUSED`
        );
      }

      if (input.voiceProfileId) {
        await assertVoiceProfileAccessible(repository, actor, input.voiceProfileId);
      }

      const scheduledAt =
        input.scheduledAt !== undefined ? input.scheduledAt : input.scheduledStartAt;
      const maxAttempts = input.maxAttempts ?? input.maxRetries;

      return repository.updateById(campaignId, {
        ...(input.voiceProfileId !== undefined ? { voiceProfileId: input.voiceProfileId } : {}),
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.scriptTemplate !== undefined ? { scriptTemplate: input.scriptTemplate } : {}),
        ...(scheduledAt !== undefined ? { scheduledAt } : {}),
        ...(maxAttempts !== undefined ? { maxAttempts } : {}),
      });
    },

    async pauseCampaign(actor: AuthActor, campaignId: string): Promise<CampaignRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(campaignId);
      if (!existing) {
        throw new NotFoundError("Campaign not found");
      }
      assertCampaignOwnership(actor, existing);

      if (existing.status !== "ACTIVE") {
        throw new ConflictError(
          `Cannot pause campaign in ${existing.status} status; campaign must be ACTIVE`
        );
      }

      return repository.updateStatusById(campaignId, "PAUSED");
    },

    async resumeCampaign(actor: AuthActor, campaignId: string): Promise<CampaignRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(campaignId);
      if (!existing) {
        throw new NotFoundError("Campaign not found");
      }
      assertCampaignOwnership(actor, existing);

      if (existing.status !== "PAUSED") {
        throw new ConflictError(
          `Cannot resume campaign in ${existing.status} status; campaign must be PAUSED`
        );
      }

      return repository.updateStatusById(campaignId, "ACTIVE");
    },

    async cancelCampaign(actor: AuthActor, campaignId: string): Promise<CancelCampaignResult> {
      assertActorUserId(actor);
      const existing = await repository.findById(campaignId);
      if (!existing) {
        throw new NotFoundError("Campaign not found");
      }
      assertCampaignOwnership(actor, existing);

      if (existing.status === "COMPLETED" || existing.status === "CANCELLED") {
        throw new ConflictError(
          `Cannot cancel campaign in ${existing.status} status`
        );
      }

      return repository.cancelCampaignAndQueuedJobs(campaignId);
    },
  };
}
