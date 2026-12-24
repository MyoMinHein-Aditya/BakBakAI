import { UnauthorizedError } from "@/shared/errors/errors";
import { setRequestContextUser } from "@/shared/logging/request-context";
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
  return actor;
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
