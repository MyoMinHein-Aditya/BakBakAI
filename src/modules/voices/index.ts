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
  VoiceType,
} from "@/modules/voices/voices.types";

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
