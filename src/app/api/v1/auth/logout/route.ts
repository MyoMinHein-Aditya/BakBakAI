import { ok, withApiHandler } from "@/shared/api/api-response";
import {
  extractSessionToken,
  revokeSessionByToken,
  SESSION_COOKIE_NAMES,
} from "@/modules/auth";

export const POST = withApiHandler(async (request) => {
  const token = extractSessionToken(request);
  if (token) {
    await revokeSessionByToken(token);
  }

  const response = ok({ loggedOut: true });

  for (const cookieName of SESSION_COOKIE_NAMES) {
    response.cookies.set(cookieName, "", {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      secure: cookieName.startsWith("__Secure-"),
      maxAge: 0,
      expires: new Date(0),
    });
  }

  return response;
});
