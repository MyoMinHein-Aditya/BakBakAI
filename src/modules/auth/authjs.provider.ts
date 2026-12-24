import {
  mapPrismaRoleToAuthRole,
  type AuthActor,
  type AuthProvider,
} from "@/modules/auth/auth.types";

export const SESSION_COOKIE_NAMES = [
  "__Secure-authjs.session-token",
  "authjs.session-token",
  "__Secure-next-auth.session-token",
  "next-auth.session-token",
] as const;

export interface AuthJsSessionRecord {
  sessionToken: string;
  expires: Date;
  user: {
    id: string;
    role: string;
    deletedAt: Date | null;
  } | null;
}

export type SessionLookupFn = (sessionToken: string) => Promise<AuthJsSessionRecord | null>;
export type SessionDeleteFn = (sessionToken: string) => Promise<number>;

/**
 * Extracts the Auth.js session token from the incoming request's `Cookie` header.
 */
export function extractSessionToken(request: Request): string | null {
  const cookieHeader = request.headers.get("cookie");
  if (!cookieHeader) {
    return null;
  }

  const pairs = cookieHeader.split(";");
  const cookieMap = new Map<string, string>();

  for (const pair of pairs) {
    const eqIndex = pair.indexOf("=");
    if (eqIndex <= 0) {
      continue;
    }
    const key = pair.slice(0, eqIndex).trim();
    const rawValue = pair.slice(eqIndex + 1).trim();
    if (!key || !rawValue) {
      continue;
    }
    try {
      cookieMap.set(key, decodeURIComponent(rawValue));
    } catch {
      return null;
    }
  }

  for (const cookieName of SESSION_COOKIE_NAMES) {
    const token = cookieMap.get(cookieName);
    if (token && token.trim().length > 0) {
      return token.trim();
    }
  }

  return null;
}

async function defaultFindSessionByToken(
  sessionToken: string
): Promise<AuthJsSessionRecord | null> {
  const { prisma } = await import("@/infrastructure/database/prisma");
  return prisma.session.findUnique({
    where: { sessionToken },
    select: {
      sessionToken: true,
      expires: true,
      user: {
        select: {
          id: true,
          role: true,
          deletedAt: true,
        },
      },
    },
  });
}

async function defaultDeleteSessionByToken(sessionToken: string): Promise<number> {
  const { prisma } = await import("@/infrastructure/database/prisma");
  const result = await prisma.session.deleteMany({
    where: { sessionToken },
  });
  return result.count;
}

/**
 * Revokes an Auth.js database session by deleting its PostgreSQL `Session` row.
 * Idempotent: returns `false` if the token is empty or no matching session exists.
 */
export async function revokeSessionByToken(
  token: string,
  deleteSession: SessionDeleteFn = defaultDeleteSessionByToken
): Promise<boolean> {
  const normalized = token.trim();
  if (!normalized) {
    return false;
  }
  const deletedCount = await deleteSession(normalized);
  return deletedCount > 0;
}

/**
 * Auth.js v5 database-session `AuthProvider` implementation.
 * Validates PostgreSQL-backed sessions and maps `User.id` + `User.role`
 * to `AuthActor { userId, role }`, failing closed on missing, invalid,
 * expired, or soft-deleted sessions.
 */
export class AuthJsAuthProvider implements AuthProvider {
  public readonly name = "authjs";
  private readonly findSessionByToken: SessionLookupFn;

  constructor(deps?: { findSessionByToken?: SessionLookupFn }) {
    this.findSessionByToken = deps?.findSessionByToken ?? defaultFindSessionByToken;
  }

  public async authenticateRequest(request: Request): Promise<AuthActor | null> {
    const sessionToken = extractSessionToken(request);
    if (!sessionToken) {
      return null;
    }

    const session = await this.findSessionByToken(sessionToken);
    if (!session || !session.user) {
      return null;
    }

    if (session.expires.getTime() <= Date.now()) {
      return null;
    }

    if (session.user.deletedAt !== null) {
      return null;
    }

    if (!session.user.id || session.user.id.trim().length === 0) {
      return null;
    }

    return {
      userId: session.user.id,
      role: mapPrismaRoleToAuthRole(session.user.role),
    };
  }
}

export function createAuthJsAuthProvider(deps?: {
  findSessionByToken?: SessionLookupFn;
}): AuthJsAuthProvider {
  return new AuthJsAuthProvider(deps);
}
