import type { z } from "zod";
import { ValidationError } from "@/lib/errors";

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
