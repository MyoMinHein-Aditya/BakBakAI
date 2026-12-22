import {
  getAuthProvider,
  getOptionalAuth,
  requireAuth,
  resetAuthProvider,
  setAuthProvider,
} from "@/modules/auth/auth.guard";
import { AuthJsAuthProvider } from "@/modules/auth/authjs.provider";

/**
 * Auth module — provider-neutral authentication, session types, and route guards.
 */
export const AUTH_MODULE = "auth" as const;

if (getAuthProvider().name === "unconfigured") {
  setAuthProvider(new AuthJsAuthProvider());
}

export {
  mapPrismaRoleToAuthRole,
  type AuthActor,
  type AuthProvider,
  type AuthRole,
  type AuthSession,
} from "@/modules/auth/auth.types";
export {
  getAuthProvider,
  getOptionalAuth,
  requireAuth,
  resetAuthProvider,
  setAuthProvider,
};
export {
  AuthJsAuthProvider,
  createAuthJsAuthProvider,
  extractSessionToken,
  revokeSessionByToken,
  SESSION_COOKIE_NAMES,
  type AuthJsSessionRecord,
  type SessionDeleteFn,
  type SessionLookupFn,
} from "@/modules/auth/authjs.provider";
