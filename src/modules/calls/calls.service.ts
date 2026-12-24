import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ServiceUnavailableError,
  ValidationError,
} from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import type { AuthActor } from "@/modules/auth";
import { getInternalEventAgent } from "@/modules/event-agents";
import { createBolnaVoiceProvider } from "@/modules/voice-providers/bolna.adapter";
import { assembleCallPrompt } from "@/modules/voice-providers/promptAssemblyService";
import {
  createBolnaBatch,
  scheduleBolnaBatch,
} from "@/modules/voice-providers/bolna-batch";
import { resolveVoiceProviderConfig } from "@/modules/voice-providers/provider-config";
import type { VoicePack } from "@/modules/voice-providers/voice-providers.types";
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
import { buildIdempotencyKey } from "@/infrastructure/queue/queues";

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

      const isBolnaLive = (process.env.VOICE_PROVIDER ?? "demo").trim().toLowerCase() === "bolna";
      const maxGuests = isBolnaLive
        ? Math.min(Math.max(input.maxDemoGuests ?? 500, 1), 500)
        : Math.min(Math.max(input.maxDemoGuests ?? 5, 1), 5);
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
        limit: maxGuests,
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

      // SINGLE EXECUTION PATH: When VOICE_PROVIDER=bolna, dispatch directly through
      // Bolna's official API (POST /call for single test call, POST /batches + /schedule
      // for multi-guest campaigns). Never double-dispatch through BullMQ.
      const activeProviderName = (process.env.VOICE_PROVIDER ?? "demo").trim().toLowerCase();
      if (activeProviderName === "bolna") {
        const providerCfg = resolveVoiceProviderConfig();
        if (providerCfg.provider !== "bolna") {
          throw new ServiceUnavailableError("Expected Bolna provider configuration.");
        }
        if (!providerCfg.telephonyEnabled) {
          throw new ServiceUnavailableError(
            "Outbound calling is disabled (set BOLNA_TELEPHONY_ENABLED=true)."
          );
        }

        const eventAgent = await getInternalEventAgent(campaign.eventId);
        if (!eventAgent || eventAgent.status !== "PROVISIONED" || !eventAgent.providerAgentId) {
          throw new ValidationError(
            "The invitation assistant for this event is not ready yet. Finish setup on the Event or Voice step before calling."
          );
        }

        const updatedCampaign = await repository.markCampaignActive(
          campaign.id,
          campaign.startedAt ?? new Date()
        );

        // Single call (e.g. Test Call) -> POST /call
        if (runnableTargets.length === 1) {
          const target = runnableTargets[0]!;
          const bolna = createBolnaVoiceProvider(providerCfg);
          const attemptNo = target.attemptCount + 1;
          const attemptKey = buildIdempotencyKey("attempt", target.callJobId, attemptNo);
          const attempt = await repository.createAttempt({
            userId: actor.userId,
            callJobId: target.callJobId,
            attemptNo,
            idempotencyKey: attemptKey,
            provider: "bolna",
            startedAt: new Date(),
          });

          try {
            const { prisma } = await import("@/infrastructure/database/prisma");
            const eventRow = await prisma.event.findUnique({
              where: { id: target.eventId },
              select: {
                title: true,
                eventType: true,
                hostName: true,
                venue: true,
                venueAddress: true,
                startsAt: true,
                timezone: true,
                description: true,
                scriptTemplate: true,
                eventSpecificData: true,
              },
            });
            const voicePack = (eventAgent.voicePack as VoicePack) || "ritu";
            const assembled = await assembleCallPrompt({
              event: {
                eventType: eventRow?.eventType ?? null,
                eventTitle: eventRow?.title ?? "Event Invitation",
                hostName: eventRow?.hostName ?? null,
                eventDate: eventRow?.startsAt ?? null,
                timezone: eventRow?.timezone ?? "Asia/Kolkata",
                venue: eventRow?.venue ?? null,
                venueAddress: eventRow?.venueAddress ?? null,
                description: eventRow?.description ?? null,
                customerScript: target.scriptTemplate ?? eventRow?.scriptTemplate ?? null,
                eventSpecificData:
                  eventRow?.eventSpecificData &&
                  typeof eventRow.eventSpecificData === "object" &&
                  !Array.isArray(eventRow.eventSpecificData)
                    ? (eventRow.eventSpecificData as Record<string, unknown>)
                    : null,
              },
              guest: { guestName: target.guestName },
              agentConfig: { voicePack },
            });

            const callRes = await bolna.createCall({
              callJobId: target.callJobId,
              attemptNo,
              idempotencyKey: attemptKey,
              eventId: target.eventId,
              guestId: target.guestId,
              providerAgentId: eventAgent.providerAgentId,
              recipientPhoneE164: target.phoneE164,
              guestName: assembled.resolvedVariables.guestName || null,
              promptTemplate: assembled.finalPrompt,
              variables: {
                guestName: assembled.resolvedVariables.guestName,
                hostName: assembled.resolvedVariables.hostName,
                eventName: assembled.resolvedVariables.eventName,
                eventType: assembled.resolvedVariables.eventType,
                eventDate: assembled.resolvedVariables.eventDate,
                eventTime: assembled.resolvedVariables.eventTime,
                venueName: assembled.resolvedVariables.venueName,
                venueAddress: assembled.resolvedVariables.venueAddress,
                venue: assembled.resolvedVariables.venue,
                eventDescription: assembled.resolvedVariables.eventDescription,
                agentGender: assembled.resolvedVariables.agentGender,
              },
              voicePack,
              languageCode: target.preferredLanguage ?? eventAgent.languageCode ?? "hi-IN",
            });

            await prisma.callAttempt.update({
              where: { id: attempt.id },
              data: {
                provider: "bolna",
                providerCallSid: callRes.providerCallId,
                status: callRes.status,
                globalPromptKey: assembled.metadata.globalPromptKey,
                globalPromptVersion: assembled.metadata.globalPromptVersion,
                eventPromptVersion: assembled.metadata.eventPromptVersion,
                agentGender: assembled.metadata.agentGender,
              },
            });
            await prisma.callJob.update({
              where: { id: target.callJobId },
              data: {
                status: callRes.status,
                attemptCount: attemptNo,
              },
            });

            return {
              campaign: updatedCampaign,
              jobsCreated,
              jobsExecuted: 1,
              queueBackend: "bolna-call",
              mode: "BOLNA_LIVE",
              providerBatchId: null,
            };
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : "Bolna call dispatch failed";
            const { prisma } = await import("@/infrastructure/database/prisma");
            await prisma.callAttempt.update({
              where: { id: attempt.id },
              data: {
                provider: "bolna",
                status: "FAILED",
                errorCode: "BOLNA_DISPATCH_FAILED",
                errorMessage: errMsg,
                endedAt: new Date(),
              },
            });
            await prisma.callJob.update({
              where: { id: target.callJobId },
              data: {
                status: "FAILED",
                attemptCount: attemptNo,
                lastErrorCode: "BOLNA_DISPATCH_FAILED",
                lastErrorMessage: errMsg,
                completedAt: new Date(),
              },
            });
            logger.warn("Bolna single call dispatch failed", {
              campaignId: campaign.id,
              callJobId: target.callJobId,
              error: errMsg,
            });
            throw new ServiceUnavailableError(errMsg);
          }
        }

        // Multi-guest campaign -> Bolna built-in Batch API (POST /batches -> POST /batches/:id/schedule)
        if (runnableTargets.length > 1) {
          try {
            const batch = await createBolnaBatch(providerCfg, {
              agentId: eventAgent.providerAgentId,
              contacts: runnableTargets.map((t) => ({
                phoneE164: t.phoneE164,
                name: t.guestName,
                guestId: t.guestId,
              })),
            });

            await scheduleBolnaBatch(providerCfg, batch.batchId);

            // Persist providerBatchId on campaign metadata without losing existing keys.
            const { prisma } = await import("@/infrastructure/database/prisma");
            const existingMeta =
              campaign.metadata && typeof campaign.metadata === "object"
                ? (campaign.metadata as Record<string, unknown>)
                : {};
            await prisma.campaign.update({
              where: { id: campaign.id },
              data: {
                metadata: {
                  ...existingMeta,
                  provider: "bolna",
                  providerBatchId: batch.batchId,
                  providerBatchState: "scheduled",
                },
              },
            });

            logger.info("Bolna built-in batch campaign launched", {
              campaignId: campaign.id,
              batchId: batch.batchId,
              guestCount: runnableTargets.length,
            });

            return {
              campaign: updatedCampaign,
              jobsCreated,
              jobsExecuted: runnableTargets.length,
              queueBackend: "bolna-batch",
              mode: "BOLNA_LIVE",
              providerBatchId: batch.batchId,
            };
          } catch (err) {
            const errMsg = err instanceof Error ? err.message : "Bolna batch campaign launch failed";
            const { prisma } = await import("@/infrastructure/database/prisma");
            for (const t of runnableTargets) {
              await prisma.callJob.update({
                where: { id: t.callJobId },
                data: {
                  status: "FAILED",
                  attemptCount: t.attemptCount,
                  lastErrorCode: "BOLNA_BATCH_FAILED",
                  lastErrorMessage: errMsg,
                  completedAt: new Date(),
                },
              });
            }
            logger.warn("Bolna batch campaign launch failed", {
              campaignId: campaign.id,
              error: errMsg,
            });
            throw new ServiceUnavailableError(errMsg);
          }
        }

        return {
          campaign: updatedCampaign,
          jobsCreated,
          jobsExecuted: 0,
          queueBackend: "bolna-batch",
          mode: "BOLNA_LIVE",
          providerBatchId: null,
        };
      }

      // Demo simulation fallback ONLY when VOICE_PROVIDER=demo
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
