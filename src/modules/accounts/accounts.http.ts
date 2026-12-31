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

export function shouldUseSecureCookies(request?: Request): boolean {
  const authUrl = process.env.AUTH_URL ?? getServerEnv().AUTH_URL;
  if (authUrl) {
    return authUrl.startsWith("https://");
  }
  if (request) {
    const forwardedProto = request.headers.get("x-forwarded-proto")?.split(",")[0]?.trim().toLowerCase();
    if (forwardedProto === "https") return true;
    if (forwardedProto === "http") return false;
    try {
      const protocol = new URL(request.url).protocol;
      if (protocol === "https:") return true;
      if (protocol === "http:") return false;
    } catch {
      // Fall through to NODE_ENV check
    }
  }
  return (process.env.NODE_ENV ?? getServerEnv().NODE_ENV) === "production";
}

/** Sets the same cookie Auth.js uses, so every protected route accepts the session. */
export function setSessionCookie(
  response: NextResponse,
  session: { sessionToken: string; expires: Date },
  request?: Request
): void {
  const useSecureCookies = shouldUseSecureCookies(request);
  response.cookies.set(
    useSecureCookies ? "__Secure-authjs.session-token" : "authjs.session-token",
    session.sessionToken,
    {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: useSecureCookies,
      maxAge: SESSION_MAX_AGE_SECONDS,
      expires: session.expires,
    }
  );
}
