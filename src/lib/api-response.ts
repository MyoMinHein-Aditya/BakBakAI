import { type NextRequest, NextResponse } from "next/server";
import { ZodError } from "zod";
import { AppError } from "@/lib/errors";
import { logger } from "@/lib/logger";
import { recordApiErrorEvent } from "@/lib/monitoring-events";
import { runWithRequestContext } from "@/lib/request-context";
import type { ApiErrorResponse, ApiSuccessResponse } from "@/types/common";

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

function classifyPrismaError(error: unknown): {
  status: number;
  code: string;
  message: string;
} | null {
  if (!error || typeof error !== "object") return null;
  const code = (error as { code?: unknown }).code;
  if (code === "P2025") {
    return { status: 404, code: "NOT_FOUND", message: "Requested resource was not found." };
  }
  if (code === "P2002") {
    return { status: 409, code: "CONFLICT", message: "A conflicting record already exists." };
  }
  if (code === "P2003") {
    return { status: 400, code: "BAD_REQUEST", message: "Invalid reference to related resource." };
  }
  return null;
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

  if (error instanceof ZodError) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: error.issues[0]?.message ?? "Request validation failed",
          details: error.issues.map((i) => ({ path: i.path.join("."), message: i.message })),
        },
      },
      { status: 400 }
    );
  }

  if (error instanceof SyntaxError) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "BAD_REQUEST",
          message: "Malformed JSON request body.",
        },
      },
      { status: 400 }
    );
  }

  const prismaMapped = classifyPrismaError(error);
  if (prismaMapped) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: prismaMapped.code,
          message: prismaMapped.message,
        },
      },
      { status: prismaMapped.status }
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
        if (response.status >= 400) {
          recordApiErrorEvent({
            requestId,
            endpoint: request.nextUrl?.pathname ?? new URL(request.url).pathname,
            method: request.method,
            statusCode: response.status,
            errorCategory: response.status >= 500 ? "HTTP_5XX" : "HTTP_4XX",
            message: `HTTP ${response.status}`,
          });
        }
        return response;
      } catch (error) {
        const response = fail(error);
        response.headers.set("x-request-id", requestId);
        recordApiErrorEvent({
          requestId,
          endpoint: request.nextUrl?.pathname ?? new URL(request.url).pathname,
          method: request.method,
          statusCode: response.status,
          errorCategory:
            error instanceof AppError
              ? error.code
              : error instanceof ZodError
                ? "VALIDATION_ERROR"
                : "INTERNAL_ERROR",
          message: error instanceof Error ? error.message : String(error),
        });
        return response;
      }
    });
  };
}
