import { ForbiddenError, NotFoundError, UnauthorizedError, ValidationError } from "@/lib/errors";
import type { AuthActor } from "@/modules/auth";
import { validateTtsCompatibility } from "@/modules/voice/tts-compatibility";
import {
  annotateVoiceAvailability,
  resolveActiveVoiceProvider,
} from "@/modules/voices/voices.catalog";
import type {
  CreateVoiceProfileInput,
  ListVoiceProfilesQuery,
  PaginatedResult,
  UpdateVoiceProfileInput,
  VoiceProfileRecord,
  VoiceProfileRepository,
  VoiceProfileService,
  VoiceProfileWithAvailability,
} from "@/modules/voices/voices.types";

function assertActorUserId(actor: AuthActor): string {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  return actor.userId;
}

function assertVoiceReadable(actor: AuthActor, voice: VoiceProfileRecord): void {
  if (voice.isPreset || voice.userId === null) {
    return;
  }
  if (voice.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this voice profile");
  }
}

function assertCustomVoiceMutable(actor: AuthActor, voice: VoiceProfileRecord): void {
  if (voice.isPreset || voice.userId === null) {
    throw new ForbiddenError("System voice profiles cannot be modified or deleted");
  }
  if (voice.userId !== actor.userId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to modify this voice profile");
  }
}

/**
 * Creates a provider-neutral VoiceProfileService with strict ownership and catalog rules.
 */
export function createVoiceService(repository: VoiceProfileRepository): VoiceProfileService {
  return {
    async listVoices(
      actor: AuthActor,
      query: ListVoiceProfilesQuery
    ): Promise<PaginatedResult<VoiceProfileWithAvailability>> {
      const userId = assertActorUserId(actor);
      const voiceProvider = resolveActiveVoiceProvider();
      const { items, total } = await repository.listAccessible(userId, query);
      const totalPages = total === 0 ? 0 : Math.ceil(total / query.limit);

      const annotated = items
        .map((item) => annotateVoiceAvailability(item, voiceProvider))
        .sort((a, b) => Number(b.available) - Number(a.available));

      return {
        items: annotated,
        meta: {
          page: query.page,
          limit: query.limit,
          total,
          totalPages,
          voiceProvider,
        },
      };
    },

    async getVoiceById(actor: AuthActor, voiceId: string): Promise<VoiceProfileRecord> {
      assertActorUserId(actor);
      const voice = await repository.findById(voiceId);
      if (!voice) {
        throw new NotFoundError("Voice profile not found");
      }
      assertVoiceReadable(actor, voice);
      return voice;
    },

    async createVoice(
      actor: AuthActor,
      input: CreateVoiceProfileInput
    ): Promise<VoiceProfileRecord> {
      const userId = assertActorUserId(actor);
      const provider = (input.provider ?? "sarvam").trim().toLowerCase();
      const speakerId = (input.speakerId ?? input.providerVoiceId ?? "").trim();
      const languageCode = input.languageCode ?? "hi-IN";
      if (!speakerId) {
        throw new ValidationError("Exact provider speakerId is required.");
      }
      if (provider === "sarvam") {
        const compat = validateTtsCompatibility({
          provider,
          modelId: "bulbul:v4-flash",
          voiceId: speakerId,
          languageCode,
        });
        if (!compat.compatible) {
          throw new ValidationError(compat.reason);
        }
      }
      const sampleAudioKey = input.sampleAudioKey ?? input.sampleAudioUrl ?? null;

      return repository.create(userId, {
        name: input.name,
        provider,
        speakerId,
        languageCode,
        gender: input.gender ?? null,
        sampleAudioKey,
      });
    },

    async updateVoice(
      actor: AuthActor,
      voiceId: string,
      input: UpdateVoiceProfileInput
    ): Promise<VoiceProfileRecord> {
      assertActorUserId(actor);
      const existing = await repository.findById(voiceId);
      if (!existing) {
        throw new NotFoundError("Voice profile not found");
      }
      assertCustomVoiceMutable(actor, existing);

      const resolvedProvider = (input.provider ?? existing.provider).trim().toLowerCase();
      const resolvedSpeakerId = (input.speakerId ?? input.providerVoiceId ?? existing.speakerId).trim();
      const resolvedLanguageCode = input.languageCode ?? existing.languageCode;
      if (resolvedProvider === "sarvam") {
        const compat = validateTtsCompatibility({
          provider: resolvedProvider,
          modelId: "bulbul:v4-flash",
          voiceId: resolvedSpeakerId,
          languageCode: resolvedLanguageCode,
        });
        if (!compat.compatible) {
          throw new ValidationError(compat.reason);
        }
      }
      const resolvedSampleAudioKey =
        input.sampleAudioKey !== undefined ? input.sampleAudioKey : input.sampleAudioUrl;

      return repository.updateById(voiceId, {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.provider !== undefined ? { provider: resolvedProvider } : {}),
        ...(input.speakerId !== undefined || input.providerVoiceId !== undefined
          ? { speakerId: resolvedSpeakerId }
          : {}),
        ...(input.languageCode !== undefined ? { languageCode: resolvedLanguageCode } : {}),
        ...(input.gender !== undefined ? { gender: input.gender } : {}),
        ...(resolvedSampleAudioKey !== undefined
          ? { sampleAudioKey: resolvedSampleAudioKey }
          : {}),
        ...(input.isActive !== undefined ? { isActive: input.isActive } : {}),
      });
    },

    async deleteVoice(
      actor: AuthActor,
      voiceId: string
    ): Promise<{ id: string; deleted: true }> {
      assertActorUserId(actor);
      const existing = await repository.findById(voiceId);
      if (!existing) {
        throw new NotFoundError("Voice profile not found");
      }
      assertCustomVoiceMutable(actor, existing);

      await repository.softDeleteById(voiceId);
      return { id: voiceId, deleted: true };
    },
  };
}
