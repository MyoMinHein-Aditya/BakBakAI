/**
 * Users module — B2C host profiles and account settings.
 */
export const USERS_MODULE = "users" as const;

export type {
  CreateUserInput,
  UpdateUserProfileInput,
  UserProfile,
  UserRepository,
  UserService,
} from "@/modules/users/users.types";
export {
  updateUserProfileSchema,
  type UpdateUserProfileDto,
} from "@/modules/users/users.schemas";
export { createUserService } from "@/modules/users/users.service";
export { PrismaUserRepository, prismaUserRepository } from "@/modules/users/users.repository";
