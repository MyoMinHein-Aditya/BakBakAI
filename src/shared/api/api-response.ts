import { type NextRequest, NextResponse } from "next/server";
import { AppError } from "@/shared/errors/errors";
import { logger } from "@/shared/logging/logger";
import { runWithRequestContext } from "@/shared/logging/request-context";
import type { ApiErrorResponse, ApiSuccessResponse } from "@/shared/types/common";

export function ok<T>(
  data: T,
  status = 200,
  meta?: Record<string, unknown>
): NextResponse<ApiSuccessResponse<T>> {
  return NextResponse.json(
    {
      ok: true,
      data,
      ...(meta ? { meta } : {}),
    },
    { status }
  );
}

export function fail(error: unknown): NextResponse<ApiErrorResponse> {
  if (error instanceof AppError) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: error.code,
          message: error.message,
          ...(error.details !== undefined ? { details: error.details } : {}),
        },
      },
      { status: error.statusCode }
    );
  }

  logger.error("Unhandled error in API route", {
    errorMessage: error instanceof Error ? error.message : String(error),
  });

  return NextResponse.json(
    {
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
      },
    },
    { status: 500 }
  );
}

export interface ApiRouteContext<TParams = Record<string, string | string[]>> {
  params: Promise<TParams>;
}

export type ApiRouteHandler<TParams = Record<string, string | string[]>> = (
  request: NextRequest,
  context: ApiRouteContext<TParams>
) => Promise<Response> | Response;

/**
 * Wraps an App Router API handler with:
 * - `x-request-id` extraction/generation and response header propagation
 * - `AsyncLocalStorage` request context (`correlationId`, `requestId`)
 * - Centralized `AppError` / unexpected error handling via `fail()`
 */
export function withApiHandler<TParams = Record<string, string | string[]>>(
  handler: ApiRouteHandler<TParams>
): (request: NextRequest, context: ApiRouteContext<TParams>) => Promise<Response> {
  return async (
    request: NextRequest,
    context: ApiRouteContext<TParams>
  ): Promise<Response> => {
    const incomingId = request.headers.get("x-request-id")?.trim();
    const requestId = incomingId && incomingId.length > 0 ? incomingId : crypto.randomUUID();
    const resolvedContext: ApiRouteContext<TParams> =
      context ?? { params: Promise.resolve({} as TParams) };

    return runWithRequestContext({ correlationId: requestId, requestId }, async () => {
      try {
        const response = await handler(request, resolvedContext);
        response.headers.set("x-request-id", requestId);
        return response;
      } catch (error) {
        const response = fail(error);
        response.headers.set("x-request-id", requestId);
        return response;
      }
    });
  };
}
