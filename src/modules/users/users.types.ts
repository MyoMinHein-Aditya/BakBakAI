import type { AuthActor, AuthRole } from "@/modules/auth";

export interface UserProfile {
  id: string;
  name: string | null;
  email: string | null;
  phoneE164: string | null;
  role: AuthRole;
  createdAt: Date;
  updatedAt: Date;
  deletedAt: Date | null;
}

export interface CreateUserInput {
  name?: string | null;
  email?: string | null;
  phoneE164?: string | null;
  role?: AuthRole;
}

export interface UpdateUserProfileInput {
  name?: string | null;
  email?: string | null;
}

/**
 * Repository contract for user persistence.
 * All queries for user-owned records MUST scope strictly by `userId`.
 */
export interface UserRepository {
  findById(userId: string): Promise<UserProfile | null>;
  findByPhone?(phoneE164: string): Promise<UserProfile | null>;
  create(input: CreateUserInput): Promise<UserProfile>;
  updateById(userId: string, input: UpdateUserProfileInput): Promise<UserProfile>;
  softDeleteById(userId: string): Promise<void>;
}

/**
 * Service contract for B2C host profile operations.
 * Every method accepts an authenticated `AuthActor` to enforce `userId` isolation.
 */
export interface UserService {
  getProfile(actor: AuthActor): Promise<UserProfile>;
  getUserById(actor: AuthActor, targetUserId: string): Promise<UserProfile>;
  updateProfile(actor: AuthActor, input: UpdateUserProfileInput): Promise<UserProfile>;
  deleteAccount(actor: AuthActor): Promise<void>;
}
