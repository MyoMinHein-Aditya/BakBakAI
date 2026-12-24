import type { PrismaClient, User } from "@prisma/client";
import { ForbiddenError, UnauthorizedError } from "@/shared/errors/errors";
import { mapPrismaRoleToAuthRole, type AuthActor } from "@/modules/auth";
import type {
  CreateUserInput,
  UpdateUserProfileInput,
  UserProfile,
  UserRepository,
} from "@/modules/users/users.types";

function toUserProfile(user: User & { role?: string }): UserProfile {
  return {
    id: user.id,
    name: user.name,
    email: user.email,
    phoneE164: user.phoneE164,
    role: mapPrismaRoleToAuthRole(user.role),
    createdAt: user.createdAt,
    updatedAt: user.updatedAt,
    deletedAt: user.deletedAt,
  };
}

function assertActorOwnership(actor: AuthActor, targetUserId: string): void {
  if (!actor.userId || actor.userId.trim().length === 0) {
    throw new UnauthorizedError("Authenticated actor missing userId");
  }
  if (actor.userId !== targetUserId && actor.role !== "admin") {
    throw new ForbiddenError("You do not have permission to access this user");
  }
}

/**
 * Prisma-backed `UserRepository` enforcing `userId` ownership isolation
 * on actor-scoped queries and excluding soft-deleted records.
 */
export class PrismaUserRepository implements UserRepository {
  private db: PrismaClient | undefined;

  constructor(db?: PrismaClient) {
    this.db = db;
  }

  private async getDb(): Promise<PrismaClient> {
    if (!this.db) {
      const { prisma } = await import("@/infrastructure/database/prisma");
      this.db = prisma;
    }
    return this.db;
  }

  public findById(userId: string): Promise<UserProfile | null>;
  public findById(actor: AuthActor, targetUserId: string): Promise<UserProfile | null>;
  public async findById(
    actorOrUserId: AuthActor | string,
    targetUserId?: string
  ): Promise<UserProfile | null> {
    let resolvedUserId: string;

    if (typeof actorOrUserId === "string") {
      resolvedUserId = actorOrUserId;
    } else {
      if (!targetUserId || targetUserId.trim().length === 0) {
        throw new ForbiddenError("Target userId is required");
      }
      assertActorOwnership(actorOrUserId, targetUserId);
      resolvedUserId = targetUserId;
    }

    const db = await this.getDb();
    const user = await db.user.findFirst({
      where: {
        id: resolvedUserId,
        deletedAt: null,
      },
    });

    return user ? toUserProfile(user) : null;
  }

  public async findByPhone(phoneE164: string): Promise<UserProfile | null> {
    const db = await this.getDb();
    const user = await db.user.findFirst({
      where: {
        phoneE164,
        deletedAt: null,
      },
    });

    return user ? toUserProfile(user) : null;
  }

  public async create(input: CreateUserInput): Promise<UserProfile> {
    const db = await this.getDb();
    const user = await db.user.create({
      data: {
        name: input.name ?? null,
        email: input.email ?? null,
        phoneE164: input.phoneE164 ?? null,
        role: input.role === "admin" ? "ADMIN" : "HOST",
      },
    });

    return toUserProfile(user);
  }

  public async updateById(
    userId: string,
    input: UpdateUserProfileInput
  ): Promise<UserProfile> {
    const db = await this.getDb();
    const user = await db.user.update({
      where: { id: userId },
      data: {
        ...(input.name !== undefined ? { name: input.name } : {}),
        ...(input.email !== undefined ? { email: input.email } : {}),
      },
    });

    return toUserProfile(user);
  }

  public async softDeleteById(userId: string): Promise<void> {
    const db = await this.getDb();
    await db.user.update({
      where: { id: userId },
      data: { deletedAt: new Date() },
    });
  }
}

export const prismaUserRepository = new PrismaUserRepository();
