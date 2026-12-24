import { afterEach, describe, expect, it, vi } from "vitest";
import { fail, ok } from "@/shared/api/api-response";
import {
  AppError,
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitError,
  UnauthorizedError,
  ValidationError,
} from "@/shared/errors/errors";
import type { ApiResponse } from "@/shared/types/common";

describe("API response contract (ok / fail) and AppError mapping", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("returns standardized ApiSuccessResponse envelope from ok()", async () => {
    const response = ok({ id: "evt_1", title: "Mehendi" });
    const body = (await response.json()) as ApiResponse<{ id: string; title: string }>;

    expect(response.status).toBe(200);
    expect(body).toEqual({
      ok: true,
      data: { id: "evt_1", title: "Mehendi" },
    });
    expect("meta" in body).toBe(false);
  });

  it("supports custom status codes and meta in ok()", async () => {
    const response = ok([{ id: "gst_1" }], 201, { total: 1, page: 1 });
    const body = (await response.json()) as ApiResponse<Array<{ id: string }>>;

    expect(response.status).toBe(201);
    expect(body).toEqual({
      ok: true,
      data: [{ id: "gst_1" }],
      meta: { total: 1, page: 1 },
    });
  });

  it.each([
    {
      name: "ValidationError (400)",
      error: new ValidationError("Invalid guest payload", { fieldErrors: { phoneE164: ["Invalid"] } }),
      expectedStatus: 400,
      expectedCode: "VALIDATION_ERROR",
      expectedMessage: "Invalid guest payload",
      expectedDetails: { fieldErrors: { phoneE164: ["Invalid"] } },
    },
    {
      name: "UnauthorizedError (401)",
      error: new UnauthorizedError(),
      expectedStatus: 401,
      expectedCode: "UNAUTHORIZED",
      expectedMessage: "Authentication required",
    },
    {
      name: "ForbiddenError (403)",
      error: new ForbiddenError(),
      expectedStatus: 403,
      expectedCode: "FORBIDDEN",
      expectedMessage: "You do not have permission to perform this action",
    },
    {
      name: "NotFoundError (404)",
      error: new NotFoundError("Event not found"),
      expectedStatus: 404,
      expectedCode: "NOT_FOUND",
      expectedMessage: "Event not found",
    },
    {
      name: "ConflictError (409)",
      error: new ConflictError("Guest phone already exists", { phoneE164: "duplicate" }),
      expectedStatus: 409,
      expectedCode: "CONFLICT",
      expectedMessage: "Guest phone already exists",
      expectedDetails: { phoneE164: "duplicate" },
    },
    {
      name: "RateLimitError (429)",
      error: new RateLimitError(),
      expectedStatus: 429,
      expectedCode: "RATE_LIMITED",
      expectedMessage: "Too many requests",
    },
    {
      name: "Custom AppError (422)",
      error: new AppError("UNPROCESSABLE_ENTITY", "Cannot start empty campaign", 422, { guestCount: 0 }),
      expectedStatus: 422,
      expectedCode: "UNPROCESSABLE_ENTITY",
      expectedMessage: "Cannot start empty campaign",
      expectedDetails: { guestCount: 0 },
    },
  ])("maps $name to ApiErrorResponse", async ({
    error,
    expectedStatus,
    expectedCode,
    expectedMessage,
    expectedDetails,
  }) => {
    const response = fail(error);
    const body = (await response.json()) as ApiResponse<never>;

    expect(response.status).toBe(expectedStatus);
    expect(body).toEqual({
      ok: false,
      error: {
        code: expectedCode,
        message: expectedMessage,
        ...(expectedDetails !== undefined ? { details: expectedDetails } : {}),
      },
    });
  });

  it("masks unknown Error instances as INTERNAL_ERROR (500) without leaking details", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = fail(new Error("ECONNREFUSED postgresql://user:pass@localhost:5432/bakbak"));
    const body = (await response.json()) as ApiResponse<never>;

    expect(response.status).toBe(500);
    expect(body).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
      },
    });
    expect(JSON.stringify(body)).not.toContain("ECONNREFUSED");
    expect(JSON.stringify(body)).not.toContain("postgresql://");
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });

  it("masks non-Error thrown values as INTERNAL_ERROR (500)", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const response = fail("raw secret string failure");
    const body = (await response.json()) as ApiResponse<never>;

    expect(response.status).toBe(500);
    expect(body).toEqual({
      ok: false,
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected error occurred",
      },
    });
    expect(JSON.stringify(body)).not.toContain("raw secret string failure");
    expect(errorSpy).toHaveBeenCalledTimes(1);
  });
});
