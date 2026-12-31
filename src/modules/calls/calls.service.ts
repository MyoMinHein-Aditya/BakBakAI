import { resolveTypedTestGuest } from "@/modules/calls/test-call";
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  ValidationError,
} from "@/lib/errors";
import type { AuthActor } from "@/modules/auth";
import { preloadCallContext } from "@/voice-bridge/runtime";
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
import { getServerEnv } from "@/config/env";
import { resolveCanonicalSarvamConfig } from "@/modules/voice/sarvam-config";
import {
  assertCanCreateOrLaunchCampaign,
  assertCanStartSingleTestCall,
  assertNoActiveTrialCallForOrganization,
} from "@/modules/wallet/trial";
import {
  BolnaApiError,
  createBolnaAgentClientFromEnv,
  createTelephonyAdapter,
  type BolnaAgentClient,
  type TelephonyAdapter,
} from "@/modules/telephony";
import { prisma } from "@/lib/prisma";
import { createComplianceService } from "@/modules/compliance";
import { walletCallBilling, type CallBilling } from "@/modules/wallet";
import { getAccountAccessStatus } from "@/modules/wallet/access";
import { buildIdempotencyKey } from "@/workers/queues";

const STARTABLE_CAMPAIGN_STATUSES = new Set(["DRAFT", "SCHEDULED", "PAUSED"]);

export interface SingleTestCallInput {
  eventId: string;
  guestId?: string;
  /** A number the host typed, used instead of guestId. */
  phone?: string;
  confirmPaidCall: boolean;
}

export interface SingleTestCallResult {
  callJobId: string;
  callAttemptId: string;
  campaignId: string;
  status: string;
  mode: "DEMO_SIMULATION" | "LIVE_PROVIDER";
  executionMode?: "REAL" | "DEMO_SIMULATION";
  billingCoverage?: "TRIAL" | "PAID";
  provider: string;
  providerCallSid: string | null;
  durationSeconds: number | null;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface CallsService {
  startDemoCampaign(
    actor: AuthActor,
    campaignId: string,
    input?: StartCampaignInput
  ): Promise<StartCampaignResult>;
  startSingleTestCall?(
    actor: AuthActor,
    input: SingleTestCallInput
  ): Promise<SingleTestCallResult>;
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
  /** Overrides the adapter chosen by VOICE_PROVIDER. Used in tests. */
  telephonyAdapter?: TelephonyAdapter;
  /** Overrides the Bolna agent client. Used in tests. */
  bolnaAgentClient?: BolnaAgentClient;
  /** Overrides wallet billing. Used in tests. */
  billing?: CallBilling;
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

type CampaignForAgent = NonNullable<Awaited<ReturnType<CallsRepository["findCampaignById"]>>>;

/**
 * Makes the campaign's agent exist in the host's Bolna account with the chosen voice and
 * script, and returns its id. `BOLNA_AGENT_ID` overrides this with a hand-made agent.
 */
async function ensureBolnaAgent(
  campaign: CampaignForAgent,
  repository: CallsRepository,
  client?: BolnaAgentClient
): Promise<string> {
  const env = getServerEnv();
  if (env.BOLNA_AGENT_ID) {
    return env.BOLNA_AGENT_ID;
  }

  const metadata =
    campaign.metadata && typeof campaign.metadata === "object" && !Array.isArray(campaign.metadata)
      ? (campaign.metadata as Record<string, unknown>)
      : {};
  const existingAgentId = typeof metadata.bolnaAgentId === "string" ? metadata.bolnaAgentId : null;

  try {
    const bolna = client ?? createBolnaAgentClientFromEnv(env);
    const agentId = await bolna.upsertAgent({
      existingAgentId,
      name: `BakBak - ${campaign.event.title}`,
      scriptTemplate: campaign.scriptTemplate ?? campaign.event.scriptTemplate,
      languageCode:
        campaign.voiceProfile?.languageCode ?? campaign.languageCode ?? campaign.event.languageCode,
      speakerId: campaign.voiceProfile?.speakerId ?? null,
    });
    if (agentId !== existingAgentId) {
      await repository.saveCampaignMetadata(campaign.id, { bolnaAgentId: agentId });
    }
    if (metadata.bolnaExtractionsFor !== agentId) {
      const ready = await bolna.ensureExtractions(agentId);
      if (ready) {
        await repository.saveCampaignMetadata(campaign.id, { bolnaExtractionsFor: agentId });
      }
    }
    return agentId;
  } catch (error) {
    if (error instanceof BolnaApiError) {
      throw new ConflictError(`Bolna could not save the agent: ${error.message}`);
    }
    throw error;
  }
}

export function createCallsService(options: CreateCallsServiceOptions = {}): CallsService {
  const repository = options.repository ?? createPrismaCallsRepository();
  const enqueueFn = options.enqueueFn ?? tryEnqueueDemoCallJobs;
  const billing = options.billing ?? walletCallBilling;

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

      const telephonyAdapter = options.telephonyAdapter ?? createTelephonyAdapter(getServerEnv());
      const isLive = telephonyAdapter.mode === "LIVE_PROVIDER";

      const maxGuestsLimit = isLive
        ? Math.min(Math.max(input.maxDemoGuests ?? 1000, 1), 5000)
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
        limit: maxGuestsLimit,
      });

      if (guests.length === 0) {
        throw new ValidationError("No eligible guests found for this campaign");
      }

      const accessStatus = await getAccountAccessStatus(actor.userId);
      const launchAccess = await assertCanCreateOrLaunchCampaign(actor, {
        eligibleGuestCount: guests.length,
      });
      // Live calls cost money unless the account is an exempt internal team account or eligible free trial campaign.
      if (isLive && !accessStatus.isInternalTeam && launchAccess.mode !== "TRIAL") {
        await billing.assertCanAfford(actor.userId, guests.length);
      }

      const agentId =
        telephonyAdapter.provider === "bolna"
          ? await ensureBolnaAgent(campaign, repository, options.bolnaAgentClient)
          : null;

      const maxAttempts = isLive ? 1 : DEMO_MAX_RETRIES + 1;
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
            agentId: agentId ?? undefined,
            context: {
              eventTitle: campaign.event.title,
              eventStartsAt: campaign.event.startsAt,
              eventVenue: campaign.event.venue,
              timezone: campaign.event.timezone,
              hostName: campaign.event.user.name,
            },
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

      let finalCampaign = updatedCampaign;
      if (!isLive && (await repository.completeCampaignIfDone?.(campaign.id))) {
        finalCampaign = { ...updatedCampaign, status: "COMPLETED" };
      }

      return {
        campaign: finalCampaign,
        jobsCreated,
        jobsExecuted,
        queueBackend,
        mode: isLive ? "LIVE_PROVIDER" : "DEMO_SIMULATION",
        provider: telephonyAdapter.provider,
        agentId,
      };
    },

    async startSingleTestCall(actor, input) {
      if (!input.confirmPaidCall) {
        throw new ValidationError("Explicit confirmation is required before placing a Single Test Call");
      }

      const event = await prisma.event.findFirst({
        where: { id: input.eventId, deletedAt: null },
        select: {
          id: true,
          userId: true,
          title: true,
          startsAt: true,
          venue: true,
          timezone: true,
          languageCode: true,
          scriptTemplate: true,
          defaultVoiceProfileId: true,
          defaultVoiceProfile: { select: { speakerId: true, languageCode: true, provider: true } },
          user: { select: { name: true } },
        },
      });
      if (!event) {
        throw new NotFoundError("Event not found");
      }
      if (event.userId !== actor.userId && actor.role !== "admin") {
        throw new ForbiddenError("You do not have access to this event");
      }

      if (!input.guestId && !input.phone) {
        throw new ValidationError("Choose a guest or type a phone number");
      }
      const typedGuestId = input.phone
        ? await resolveTypedTestGuest(actor, event.id, input.phone)
        : null;
      const guest = await prisma.guest.findFirst({
        // A typed number is kept as a hidden guest, so only that one may be soft-deleted.
        where: typedGuestId
          ? { id: typedGuestId, eventId: event.id }
          : { id: input.guestId, eventId: event.id, deletedAt: null },
        select: { id: true, name: true, phoneE164: true, preferredLanguage: true, isEligible: true },
      });
      if (!guest) {
        throw new NotFoundError("Guest not found for this event");
      }
      if (!guest.isEligible) {
        throw new ValidationError("Selected guest is marked ineligible for calling");
      }

      const compliance = createComplianceService();
      const allowed = await compliance.filterOutOptedOut(event.userId, [guest]);
      if (allowed.length === 0) {
        throw new ValidationError("Selected guest has opted out of receiving calls");
      }

      const env = getServerEnv();
      const accessStatus = await getAccountAccessStatus(actor.userId);
      const telephonyAdapter = options.telephonyAdapter ?? createTelephonyAdapter(env);
      const isLive = telephonyAdapter.mode === "LIVE_PROVIDER";
      if (env.VOICE_PROVIDER === "exotel" || env.VOICE_PROVIDER === "plivo") {
        try {
          resolveCanonicalSarvamConfig(env, {
            agentConfig: {
              ttsProvider: event.defaultVoiceProfile?.provider ?? undefined,
              ttsSpeaker: event.defaultVoiceProfile?.speakerId ?? undefined,
              languageCode: guest.preferredLanguage ?? event.defaultVoiceProfile?.languageCode ?? event.languageCode,
            },
          });
        } catch (err) {
          throw new ValidationError(
            err instanceof Error ? err.message : "Invalid Sarvam voice configuration for this event"
          );
        }
      }
      const callAuth = await assertCanStartSingleTestCall(actor);
      if (callAuth.mode === "TRIAL") {
        await assertNoActiveTrialCallForOrganization(actor.userId);
      }
      if (callAuth.mode === "PAID" && !accessStatus.isInternalTeam && isLive) {
        await billing.assertCanAfford(event.userId, 1);
      }

      // Isolate Single Test Call in its own dedicated campaign record (never triggers bulk dialing, maxAttempts = 1).
      const testCampaign = await prisma.campaign.create({
        data: {
          userId: event.userId,
          eventId: event.id,
          voiceProfileId: event.defaultVoiceProfileId,
          name: `Single Test Call - ${guest.name || "Guest"}`,
          status: "ACTIVE",
          startedAt: new Date(),
          languageCode: guest.preferredLanguage ?? event.languageCode,
          scriptTemplate: event.scriptTemplate,
          maxAttempts: 1,
          metadata: { kind: "SINGLE_TEST_CALL", guestId: guest.id },
        },
        select: { id: true },
      });

      const jobKey = buildIdempotencyKey("testcall", testCampaign.id, guest.id);
      const job = await prisma.callJob.create({
        data: {
          userId: event.userId,
          eventId: event.id,
          campaignId: testCampaign.id,
          guestId: guest.id,
          idempotencyKey: jobKey,
          status: "INITIATED",
          attemptCount: 1,
          maxAttempts: 1,
        },
        select: { id: true },
      });

      const attemptKey = buildIdempotencyKey("attempt", job.id, 1);
      const attempt = await repository.createAttempt({
        userId: event.userId,
        callJobId: job.id,
        attemptNo: 1,
        idempotencyKey: attemptKey,
        provider: telephonyAdapter.provider,
        startedAt: new Date(),
      });

      const result = await telephonyAdapter.initiateCall({
        callJobId: job.id,
        attemptNo: 1,
        idempotencyKey: attemptKey,
        toPhoneE164: guest.phoneE164,
        guestName: guest.name,
        scriptTemplate: event.scriptTemplate,
        languageCode: guest.preferredLanguage ?? event.languageCode,
        mode: telephonyAdapter.mode,
        context: {
          eventTitle: event.title,
          eventStartsAt: event.startsAt,
          eventVenue: event.venue,
          timezone: event.timezone,
          hostName: event.user.name,
        },
      });

      await repository.completeAttempt(attempt.id, {
        provider: result.provider,
        providerCallSid: result.providerCallSid,
        status: result.status,
        durationSeconds: result.durationSeconds,
        endedAt: result.status === "INITIATED" ? null : new Date(),
        errorCode: result.errorCode,
        errorMessage: result.errorMessage,
      });

      if (result.status === "INITIATED" && (result.provider === "exotel" || result.provider === "plivo")) {
        await preloadCallContext(result.providerCallSid).catch(() => undefined);
      }

      const isTerminal = result.status !== "INITIATED";
      await repository.updateCallJob(job.id, {
        status: result.status,
        attemptCount: 1,
        lastErrorCode: result.errorCode ?? null,
        lastErrorMessage: result.errorMessage ?? null,
        completedAt: isTerminal ? new Date() : null,
      });

      if (isTerminal) {
        await prisma.campaign.update({
          where: { id: testCampaign.id },
          data: { status: "COMPLETED", completedAt: new Date() },
        });
      }

      return {
        callJobId: job.id,
        callAttemptId: attempt.id,
        campaignId: testCampaign.id,
        status: result.status,
        mode: isLive ? "LIVE_PROVIDER" : "DEMO_SIMULATION",
        executionMode: isLive ? "REAL" : "DEMO_SIMULATION",
        billingCoverage: callAuth.mode === "TRIAL" ? "TRIAL" : "PAID",
        provider: telephonyAdapter.provider,
        providerCallSid: result.providerCallSid ?? null,
        durationSeconds: result.durationSeconds ?? null,
        errorCode: result.errorCode ?? null,
        errorMessage: result.errorMessage ?? null,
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
