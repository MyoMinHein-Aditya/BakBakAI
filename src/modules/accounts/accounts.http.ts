import type { NextResponse } from "next/server";
import type { z } from "zod";
import { getServerEnv } from "@/config/env";
import { ValidationError } from "@/lib/errors";
import { SESSION_MAX_AGE_SECONDS } from "@/modules/accounts/accounts.service";

/**
 * Reads and validates a JSON body. Requiring the JSON content type stops another
 * site from posting these forms with the visitor's browser.
 */
export async function readJsonBody<T>(
  request: Request,
  schema: z.ZodType<T, z.ZodTypeDef, unknown>
): Promise<T> {
  if (!request.headers.get("content-type")?.startsWith("application/json")) {
    throw new ValidationError("Send the request as JSON");
  }
  const parsed = schema.safeParse(await request.json().catch(() => null));
  if (!parsed.success) {
    throw new ValidationError(parsed.error.issues[0]?.message ?? "Check the form and try again");
  }
  return parsed.data;
}

/** Sets the same cookie Auth.js uses, so every protected route accepts the session. */
export function setSessionCookie(
  response: NextResponse,
  session: { sessionToken: string; expires: Date }
): void {
  const isProduction = getServerEnv().NODE_ENV === "production";
  response.cookies.set(
    isProduction ? "__Secure-authjs.session-token" : "authjs.session-token",
    session.sessionToken,
    {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: isProduction,
      maxAge: SESSION_MAX_AGE_SECONDS,
      expires: session.expires,
    }
  );
}
