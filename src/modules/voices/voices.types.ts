import type { AuthActor } from "@/modules/auth";

export type VoiceType = "SYSTEM" | "CUSTOM";

export interface VoiceProfileRecord {
  id: string;
  userId: string | null;
  type: VoiceType;
  name: string;
  provider: string;
  speakerId: string;
  languageCode: string;
  gender: string | null;
  sampleAudioKey: string | null;
  isPreset: boolean;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface VoiceProfileWithAvailability extends VoiceProfileRecord {
  available: boolean;
  unavailableReason: string | null;
}

export interface CreateVoiceProfileInput {
  name: string;
  provider?: string;
  speakerId?: string;
  providerVoiceId?: string;
  languageCode?: string;
  gender?: string | null;
  sampleAudioKey?: string | null;
  sampleAudioUrl?: string | null;
}

export interface UpdateVoiceProfileInput {
  name?: string;
  provider?: string;
  speakerId?: string;
  providerVoiceId?: string;
  languageCode?: string;
  gender?: string | null;
  sampleAudioKey?: string | null;
  sampleAudioUrl?: string | null;
  isActive?: boolean;
}

export interface ListVoiceProfilesQuery {
  page: number;
  limit: number;
  languageCode?: string;
  type?: "SYSTEM" | "CUSTOM" | "CLONED";
  search?: string;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
  voiceProvider?: string;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

export interface VoiceProfileRepository {
  listAccessible(
    actorUserId: string,
    query: ListVoiceProfilesQuery
  ): Promise<{ items: VoiceProfileRecord[]; total: number }>;
  findById(voiceId: string): Promise<VoiceProfileRecord | null>;
  create(
    userId: string,
    data: {
      name: string;
      provider: string;
      speakerId: string;
      languageCode: string;
      gender: string | null;
      sampleAudioKey: string | null;
    }
  ): Promise<VoiceProfileRecord>;
  updateById(
    voiceId: string,
    data: {
      name?: string;
      provider?: string;
      speakerId?: string;
      languageCode?: string;
      gender?: string | null;
      sampleAudioKey?: string | null;
      isActive?: boolean;
    }
  ): Promise<VoiceProfileRecord>;
  softDeleteById(voiceId: string): Promise<void>;
}

export interface VoiceProfileService {
  listVoices(
    actor: AuthActor,
    query: ListVoiceProfilesQuery
  ): Promise<PaginatedResult<VoiceProfileWithAvailability>>;
  getVoiceById(actor: AuthActor, voiceId: string): Promise<VoiceProfileRecord>;
  createVoice(
    actor: AuthActor,
    input: CreateVoiceProfileInput
  ): Promise<VoiceProfileRecord>;
  updateVoice(
    actor: AuthActor,
    voiceId: string,
    input: UpdateVoiceProfileInput
  ): Promise<VoiceProfileRecord>;
  deleteVoice(actor: AuthActor, voiceId: string): Promise<{ id: string; deleted: true }>;
}
