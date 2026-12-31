import { UnauthorizedError } from "@/lib/errors";
import { setRequestContextUser } from "@/lib/request-context";
import type { AuthActor, AuthProvider } from "@/modules/auth/auth.types";

/**
 * Fail-closed default provider used until an auth provider is approved and registered.
 */
class UnconfiguredAuthProvider implements AuthProvider {
  public readonly name = "unconfigured";

  public async authenticateRequest(_request: Request): Promise<AuthActor | null> {
    return null;
  }
}

let activeProvider: AuthProvider = new UnconfiguredAuthProvider();

/**
 * Registers the active `AuthProvider` implementation for `requireAuth` and `getOptionalAuth`.
 */
export function setAuthProvider(provider: AuthProvider): void {
  activeProvider = provider;
}

/**
 * Returns the currently registered `AuthProvider`.
 */
export function getAuthProvider(): AuthProvider {
  return activeProvider;
}

/**
 * Resets the active `AuthProvider` back to the fail-closed default.
 */
export function resetAuthProvider(): void {
  activeProvider = new UnconfiguredAuthProvider();
}

/**
 * Attempts to resolve the authenticated actor from the incoming request without throwing.
 */
export async function getOptionalAuth(request: Request): Promise<AuthActor | null> {
  const actor = await activeProvider.authenticateRequest(request);
  if (!actor || typeof actor.userId !== "string" || actor.userId.trim().length === 0) {
    return null;
  }
  return (await resolveViewAs(request, actor)) ?? actor;
}

/**
 * Super admins can open another user's whole account by sending `x-view-as-user: <userId>`.
 * The header is ignored for everyone else, and for unknown or deleted users.
 */
async function resolveViewAs(request: Request, actor: AuthActor): Promise<AuthActor | null> {
  const targetId = request.headers.get("x-view-as-user")?.trim();
  if (!targetId || targetId === actor.userId) {
    return null;
  }
  const { prisma } = await import("@/lib/prisma");
  const admin = await prisma.user.findFirst({
    where: { id: actor.userId, deletedAt: null },
    select: { role: true, email: true },
  });
  const listed = (process.env.SUPER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  const isAdmin = !!admin && (admin.role === "ADMIN" || (!!admin.email && listed.includes(admin.email.toLowerCase())));
  if (!isAdmin) {
    return null;
  }
  const target = await prisma.user.findFirst({
    where: { id: targetId, deletedAt: null },
    select: { id: true },
  });
  return target ? { userId: target.id, role: "host" } : null;
}

/**
 * Enforces authentication on protected routes.
 * Reads the verified actor from the active `AuthProvider` or throws `UnauthorizedError`.
 */
export async function requireAuth(request: Request): Promise<AuthActor> {
  const actor = await getOptionalAuth(request);
  if (!actor) {
    throw new UnauthorizedError("Authentication required");
  }

  setRequestContextUser(actor.userId);
  return actor;
}
