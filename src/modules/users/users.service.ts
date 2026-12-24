import { ForbiddenError, NotFoundError, UnauthorizedError } from "@/shared/errors/errors";
import type { AuthActor } from "@/modules/auth";
import type {
  UpdateUserProfileInput,
  UserProfile,
  UserRepository,
  UserService,
} from "@/modules/users/users.types";

function assertActorUserId(actor: AuthActor): string {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  return actor.userId;
}

/**
 * Creates a `UserService` backed by a `UserRepository`, enforcing strict `actor.userId` isolation.
 */
export function createUserService(repository: UserRepository): UserService {
  return {
    async getProfile(actor: AuthActor): Promise<UserProfile> {
      const userId = assertActorUserId(actor);
      const user = await repository.findById(userId);
      if (!user || user.deletedAt !== null) {
        throw new NotFoundError("User profile not found");
      }
      return user;
    },

    async getUserById(actor: AuthActor, targetUserId: string): Promise<UserProfile> {
      const actorUserId = assertActorUserId(actor);
      if (actorUserId !== targetUserId && actor.role !== "admin") {
        throw new ForbiddenError("You do not have permission to access this user");
      }
      const user = await repository.findById(targetUserId);
      if (!user || user.deletedAt !== null) {
        throw new NotFoundError("User profile not found");
      }
      return user;
    },

    async updateProfile(actor: AuthActor, input: UpdateUserProfileInput): Promise<UserProfile> {
      const userId = assertActorUserId(actor);
      const existing = await repository.findById(userId);
      if (!existing || existing.deletedAt !== null) {
        throw new NotFoundError("User profile not found");
      }
      return repository.updateById(userId, input);
    },

    async deleteAccount(actor: AuthActor): Promise<void> {
      const userId = assertActorUserId(actor);
      const existing = await repository.findById(userId);
      if (!existing || existing.deletedAt !== null) {
        throw new NotFoundError("User profile not found");
      }
      await repository.softDeleteById(userId);
    },
  };
}
