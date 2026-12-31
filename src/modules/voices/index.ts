export const VOICES_MODULE = "voices" as const;

export type {
  CreateVoiceProfileInput,
  ListVoiceProfilesQuery,
  PaginatedResult,
  PaginationMeta,
  UpdateVoiceProfileInput,
  VoiceProfileRecord,
  VoiceProfileRepository,
  VoiceProfileService,
  VoiceProfileWithAvailability,
  VoiceType,
} from "@/modules/voices/voices.types";

export {
  BOLNA_VERIFIED_SPEAKERS,
  PROVIDER_SPEAKER_SUPPORT,
  annotateVoiceAvailability,
  isSpeakerAvailableForProvider,
  resolveActiveVoiceProvider,
  type ActiveVoiceProvider,
} from "@/modules/voices/voices.catalog";

export {
  createVoiceSchema,
  listVoicesQuerySchema,
  updateVoiceSchema,
} from "@/modules/voices/voices.schemas";

export {
  PrismaVoiceProfileRepository,
  prismaVoiceProfileRepository,
} from "@/modules/voices/voices.repository";

export { createVoiceService } from "@/modules/voices/voices.service";
