import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import type { AuthActor } from "@/modules/auth";
import {
  createPrismaCallsRepository,
  type CallsRepository,
} from "@/modules/calls/calls.repository";
import type {
  CallJobDetail,
  CallJobListItem,
  ListCallsQuery,
  PaginationMeta,
  StartCampaignInput,
  StartCampaignResult,
} from "@/modules/calls/calls.types";
import {
  DEMO_MAX_CONCURRENT_CALLS,
  DEMO_MAX_RETRIES,
  runBoundedDemoSimulation,
  tryEnqueueDemoCallJobs,
  type DemoCallJobTarget,
} from "@/modules/calls/demo-runner";
import { createDemoTelephonyAdapter, type TelephonyAdapter } from "@/modules/telephony";
import { buildIdempotencyKey } from "@/workers/queues";

const STARTABLE_CAMPAIGN_STATUSES = new Set(["DRAFT", "SCHEDULED", "PAUSED"]);

export interface CallsService {
  startDemoCampaign(
    actor: AuthActor,
    campaignId: string,
    input?: StartCampaignInput
  ): Promise<StartCampaignResult>;
  listCalls(
    actor: AuthActor,
    query: ListCallsQuery
  ): Promise<{ items: CallJobListItem[]; meta: PaginationMeta }>;
  listCampaignCalls(
    actor: AuthActor,
    campaignId: string,
    query: Omit<ListCallsQuery, "campaignId">
  ): Promise<{ items: CallJobListItem[]; meta: PaginationMeta }>;
  getCallById(actor: AuthActor, callId: string): Promise<CallJobDetail>;
}

export interface CreateCallsServiceOptions {
  repository?: CallsRepository;
  telephonyAdapter?: TelephonyAdapter;
  enqueueFn?: (jobs: DemoCallJobTarget[]) => Promise<"bullmq" | "db-fallback">;
}

function buildMeta(page: number, limit: number, total: number): PaginationMeta {
  return {
    page,
    limit,
    total,
    totalPages: total === 0 ? 0 : Math.ceil(total / limit),
  };
}

export function createCallsService(options: CreateCallsServiceOptions = {}): CallsService {
  const repository = options.repository ?? createPrismaCallsRepository();
  const telephonyAdapter = options.telephonyAdapter ?? createDemoTelephonyAdapter();
  const enqueueFn = options.enqueueFn ?? tryEnqueueDemoCallJobs;

  return {
    async startDemoCampaign(actor, campaignId, input = {}) {
      const campaign = await repository.findCampaignById(campaignId);
      if (!campaign || campaign.event.deletedAt !== null) {
        throw new NotFoundError("Campaign not found");
      }
      if (campaign.userId !== actor.userId) {
        throw new ForbiddenError("You do not have permission to start this campaign");
      }
      if (!STARTABLE_CAMPAIGN_STATUSES.has(campaign.status)) {
        throw new ConflictError(
          `Campaign in status ${campaign.status} cannot be started`,
          { status: campaign.status }
        );
      }

      const maxDemoGuests = Math.min(Math.max(input.maxDemoGuests ?? 5, 1), 5);
      const metadataGuestIds =
        campaign.metadata &&
        typeof campaign.metadata === "object" &&
        Array.isArray((campaign.metadata as Record<string, unknown>).guestIds)
          ? ((campaign.metadata as Record<string, unknown>).guestIds as string[])
          : undefined;
      const guestIds = input.guestIds ?? metadataGuestIds;

      const guests = await repository.findEligibleGuests({
        userId: actor.userId,
        eventId: campaign.eventId,
        guestIds,
        limit: maxDemoGuests,
      });

      if (guests.length === 0) {
        throw new ValidationError("No eligible guests found for this campaign");
      }

      const maxAttempts = DEMO_MAX_RETRIES + 1;
      let jobsCreated = 0;
      const runnableTargets: DemoCallJobTarget[] = [];

      for (const guest of guests) {
        const idempotencyKey = buildIdempotencyKey("calljob", campaign.id, guest.id);
        const { job, created } = await repository.findOrCreateCallJob({
          userId: actor.userId,
          eventId: campaign.eventId,
          campaignId: campaign.id,
          guestId: guest.id,
          idempotencyKey,
          maxAttempts,
        });

        if (created) {
          jobsCreated += 1;
        }

        if (job.status === "QUEUED" && job.attemptCount < maxAttempts) {
          runnableTargets.push({
            callJobId: job.id,
            userId: actor.userId,
            eventId: campaign.eventId,
            campaignId: campaign.id,
            guestId: guest.id,
            guestName: guest.name,
            phoneE164: guest.phoneE164,
            preferredLanguage:
              guest.preferredLanguage ?? campaign.languageCode ?? campaign.event.languageCode,
            scriptTemplate: campaign.scriptTemplate ?? campaign.event.scriptTemplate,
            attemptCount: job.attemptCount,
          });
        }
      }

      const updatedCampaign = await repository.markCampaignActive(
        campaign.id,
        campaign.startedAt ?? new Date()
      );

      const queueBackend =
        runnableTargets.length > 0 ? await enqueueFn(runnableTargets) : "db-fallback";

      const jobsExecuted = await runBoundedDemoSimulation(
        runnableTargets,
        telephonyAdapter,
        repository,
        DEMO_MAX_CONCURRENT_CALLS
      );

      return {
        campaign: updatedCampaign,
        jobsCreated,
        jobsExecuted,
        queueBackend,
        mode: "DEMO_SIMULATION",
      };
    },

    async listCalls(actor, query) {
      const { items, total } = await repository.listCallJobs(actor.userId, query);
      return {
        items,
        meta: buildMeta(query.page, query.limit, total),
      };
    },

    async listCampaignCalls(actor, campaignId, query) {
      const campaign = await repository.findCampaignById(campaignId);
      if (!campaign || campaign.event.deletedAt !== null) {
        throw new NotFoundError("Campaign not found");
      }
      if (campaign.userId !== actor.userId) {
        throw new ForbiddenError("You do not have permission to view calls for this campaign");
      }

      const { items, total } = await repository.listCallJobs(actor.userId, {
        ...query,
        campaignId,
      });
      return {
        items,
        meta: buildMeta(query.page, query.limit, total),
      };
    },

    async getCallById(actor, callId) {
      const job = await repository.findCallJobById(callId);
      if (!job) {
        throw new NotFoundError("Call job not found");
      }
      if (job.userId !== actor.userId) {
        throw new ForbiddenError("You do not have permission to access this call job");
      }
      return job;
    },
  };
}
