import { z } from "zod";
import { ok, withApiHandler } from "@/shared/api/api-response";
import { ConflictError } from "@/shared/errors/errors";
import { prisma } from "@/infrastructure/database/prisma";
import { enforceRateLimit, getClientIp } from "@/infrastructure/cache/rate-limit";
import { parseJsonBody } from "@/shared/validation/validation";
import { mapPrismaRoleToAuthRole } from "@/modules/auth/auth.types";
import {
  generateSessionToken,
  getSessionCookieName,
  hashPassword,
  SESSION_MAX_AGE_SECONDS,
} from "@/modules/auth/password";

const registerSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(120),
    email: z.string().trim().toLowerCase().email("Enter a valid email address").max(255),
    password: z.string().min(8, "Password must be at least 8 characters").max(128),
  })
  .strict();

export const POST = withApiHandler(async (request) => {
  await enforceRateLimit({
    bucket: "auth-register",
    identifier: getClientIp(request),
    limit: 10,
    windowSeconds: 60,
  });

  const input = await parseJsonBody(request, registerSchema);

  const existing = await prisma.user.findUnique({
    where: { email: input.email },
    select: { id: true },
  });

  if (existing) {
    throw new ConflictError("An account with this email already exists");
  }

  const passwordHash = hashPassword(input.password);
  const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  const sessionToken = generateSessionToken();

  const user = await prisma.user.create({
    data: {
      name: input.name,
      email: input.email,
      passwordHash,
      role: "HOST",
      sessions: {
        create: {
          sessionToken,
          expires,
        },
      },
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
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
    201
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
