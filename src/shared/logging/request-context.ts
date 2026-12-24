import { AsyncLocalStorage } from "node:async_hooks";

export interface RequestContext {
  correlationId: string;
  requestId: string;
  userId?: string;
}

const requestContextStorage = new AsyncLocalStorage<RequestContext>();

/**
 * Runs `fn` within an isolated AsyncLocalStorage request context.
 */
export function runWithRequestContext<T>(context: RequestContext, fn: () => T): T {
  return requestContextStorage.run(context, fn);
}

/**
 * Returns the active request context, if running inside `runWithRequestContext`.
 */
export function getRequestContext(): RequestContext | undefined {
  return requestContextStorage.getStore();
}

/**
 * Returns the active correlationId from the current request context, if any.
 */
export function getCorrelationId(): string | undefined {
  return requestContextStorage.getStore()?.correlationId;
}

/**
 * Attaches the authenticated userId to the active request context, if present.
 */
export function setRequestContextUser(userId: string): void {
  const store = requestContextStorage.getStore();
  if (store) {
    store.userId = userId;
  }
}
