import { NextResponse } from "next/server";
import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import {
  createDatabaseSessionCookie,
  verifyPassword,
} from "@/modules/auth/password-auth";

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email("Valid email is required"),
  password: z.string().min(1, "Password is required"),
});

export const POST = withApiHandler(async (request) => {
  const body = await request.json().catch(() => null);
  const parsed = loginSchema.safeParse(body);

  if (!parsed.success) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "VALIDATION_ERROR",
          message: parsed.error.issues[0]?.message ?? "Invalid input",
        },
      },
      { status: 400 }
    );
  }

  const { email, password } = parsed.data;

  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
      passwordHash: true,
      deletedAt: true,
    },
  });

  if (!user || user.deletedAt !== null) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password.",
        },
      },
      { status: 401 }
    );
  }

  if (!user.passwordHash) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "USE_GOOGLE_SIGNIN",
          message: "This account uses Google sign-in. Please continue with Google.",
        },
      },
      { status: 401 }
    );
  }

  const valid = await verifyPassword(password, user.passwordHash);
  if (!valid) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "INVALID_CREDENTIALS",
          message: "Invalid email or password.",
        },
      },
      { status: 401 }
    );
  }

  const response = ok({
    user: {
      id: user.id,
      name: user.name,
      email: user.email,
      role: user.role,
    },
  });
  await createDatabaseSessionCookie(user.id, response);
  return response;
});