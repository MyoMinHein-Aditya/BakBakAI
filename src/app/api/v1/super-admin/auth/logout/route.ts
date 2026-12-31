import { ok, withApiHandler } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import {
  extractSessionToken,
  getOptionalAuth,
  revokeSessionByToken,
  SESSION_COOKIE_NAMES,
} from "@/modules/auth";

export const POST = withApiHandler(async (request) => {
  const actor = await getOptionalAuth(request).catch(() => null);
  const token = extractSessionToken(request);
  if (token) {
    await revokeSessionByToken(token).catch(() => undefined);
  }
  if (actor?.userId) {
    const ipAddress =
      request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
      request.headers.get("x-real-ip")?.trim() ??
      null;
    await prisma.auditLog
      .create({
        data: {
          userId: actor.userId,
          actorId: actor.userId,
          action: "SUPER_ADMIN_LOGOUT",
          entityType: "SuperAdminSession",
          entityId: actor.userId,
          ipAddress,
          metadata: { success: true },
        },
      })
      .catch(() => undefined);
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
