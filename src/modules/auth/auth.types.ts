export type AuthRole = "host" | "admin";

export interface AuthActor {
  userId: string;
  role: AuthRole;
}

export interface AuthSession {
  actor: AuthActor;
  expiresAt?: Date;
}

/**
 * Provider-neutral authentication boundary.
 * Concrete adapters (Phone OTP, Auth.js, or Clerk) implement this interface
 * after the Phase 1 Auth Decision Gate is approved.
 */
export interface AuthProvider {
  readonly name: string;
  authenticateRequest(request: Request): Promise<AuthActor | null>;
}

/**
 * Maps a database `UserRole` enum value (`HOST` | `ADMIN`) to the
 * provider-neutral `AuthRole` (`"host"` | `"admin"`).
 */
export function mapPrismaRoleToAuthRole(role: unknown): AuthRole {
  if (role === "ADMIN" || role === "admin") {
    return "admin";
  }
  return "host";
}
