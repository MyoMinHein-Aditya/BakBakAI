import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { UnauthorizedError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { enforceRateLimit, getClientIp } from "@/lib/rate-limit";
import { parseJsonBody } from "@/lib/validation";
import { mapPrismaRoleToAuthRole } from "@/modules/auth/auth.types";
import {
  generateSessionToken,
  getSessionCookieName,
  SESSION_MAX_AGE_SECONDS,
  verifyPassword,
} from "@/modules/auth/password";

const loginSchema = z
  .object({
    email: z.string().trim().toLowerCase().email("Enter a valid email address").max(255),
    password: z.string().min(1, "Password is required").max(128),
  })
  .strict();

export const POST = withApiHandler(async (request) => {
  await enforceRateLimit({
    bucket: "auth-login",
    identifier: getClientIp(request),
    limit: 20,
    windowSeconds: 60,
  });

  const input = await parseJsonBody(request, loginSchema);

  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
      deletedAt: true,
    },
  });

  if (!user || user.deletedAt !== null || !verifyPassword(input.password, user.passwordHash)) {
    throw new UnauthorizedError("Invalid email or password");
  }

  const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  const sessionToken = generateSessionToken();

  await prisma.session.create({
    data: {
      sessionToken,
      userId: user.id,
      expires,
    },
  });

  const isProduction = process.env.NODE_ENV === "production";
  const response = ok(
    {
      userId: user.id,
      role: mapPrismaRoleToAuthRole(user.role),
      email: user.email,
      name: user.name,
    },
    200
  );

  response.cookies.set(getSessionCookieName(), sessionToken, {
    httpOnly: true,
    sameSite: "lax",
    path: "/",
    secure: isProduction,
    maxAge: SESSION_MAX_AGE_SECONDS,
    expires,
  });

  return response;
});
