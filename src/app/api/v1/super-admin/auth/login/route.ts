import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { UnauthorizedError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { parseJsonBody } from "@/lib/validation";
import { setSessionCookie } from "@/modules/accounts/accounts.http";
import { loginSchema } from "@/modules/accounts/accounts.schema";
import { loginAccount } from "@/modules/accounts/accounts.service";

const superAdminLoginPayloadSchema = z
  .object({
    identifier: z.string().trim().min(1).max(254).optional(),
    email: z.string().trim().min(1).max(254).optional(),
    password: z.string().min(1, "Enter your password").max(128),
  })
  .refine((data) => Boolean(data.identifier || data.email), {
    message: "Enter your Super Admin email",
    path: ["identifier"],
  });

export const POST = withApiHandler(async (request) => {
  const raw = await parseJsonBody(request, superAdminLoginPayloadSchema);
  const input = loginSchema.parse({
    identifier: (raw.identifier ?? raw.email ?? "").trim(),
    password: raw.password,
  });

  const ipAddress =
    request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() ??
    request.headers.get("x-real-ip")?.trim() ??
    null;

  let result;
  try {
    result = await loginAccount(input, { portal: "super_admin" });
  } catch (err) {
    await prisma.auditLog
      .create({
        data: {
          action: "SUPER_ADMIN_LOGIN_DENIED",
          entityType: "SuperAdminSession",
          entityId: input.identifier.toLowerCase(),
          ipAddress,
          metadata: { success: false, reason: "INVALID_CREDENTIALS_OR_ROLE" },
        },
      })
      .catch(() => undefined);
    throw err;
  }

  const dbUser = await prisma.user.findUnique({
    where: { id: result.user.id },
    select: { id: true, role: true, email: true, name: true },
  });

  if (!dbUser || dbUser.role !== "ADMIN") {
    throw new UnauthorizedError("Invalid username or password.");
  }

  await prisma.auditLog
    .create({
      data: {
        userId: dbUser.id,
        actorId: dbUser.id,
        action: "SUPER_ADMIN_LOGIN",
        entityType: "SuperAdminSession",
        entityId: dbUser.id,
        ipAddress,
        metadata: { email: dbUser.email, success: true },
      },
    })
    .catch(() => undefined);

  const response = ok(
    {
      userId: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      role: "SUPER_ADMIN",
    },
    200
  );
  setSessionCookie(response, result.session, request);
  return response;
});
