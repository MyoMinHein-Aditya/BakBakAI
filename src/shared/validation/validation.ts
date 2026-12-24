import type { z } from "zod";
import { ValidationError } from "@/shared/errors/errors";

/**
 * Parses and validates unknown input using a Zod schema.
 * Throws `ValidationError` with structured issue details on failure.
 */
export function validateInput<TSchema extends z.ZodTypeAny>(
  schema: TSchema,
  input: unknown
): z.infer<TSchema> {
  const result = schema.safeParse(input);
  if (!result.success) {
    throw new ValidationError("Request validation failed", result.error.flatten());
  }
  return result.data;
}

/**
 * Safely parses a JSON request body, throwing `ValidationError` on malformed JSON.
 * When a Zod schema is provided, also validates the parsed payload against it.
 */
export async function parseJsonBody(request: Request): Promise<unknown>;
export async function parseJsonBody<TSchema extends z.ZodTypeAny>(
  request: Request,
  schema: TSchema
): Promise<z.infer<TSchema>>;
export async function parseJsonBody<TSchema extends z.ZodTypeAny>(
  request: Request,
  schema?: TSchema
): Promise<unknown> {
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    throw new ValidationError("Invalid JSON request body");
  }

  if (schema) {
    return validateInput(schema, raw);
  }

  return raw;
}
