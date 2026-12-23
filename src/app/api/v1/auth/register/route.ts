import { NextResponse } from "next/server";
import { z } from "zod";
import { ok, withApiHandler } from "@/lib/api-response";
import { prisma } from "@/lib/prisma";
import {
  createDatabaseSessionCookie,
  hashPassword,
} from "@/modules/auth/password-auth";

const registerSchema = z.object({
  name: z.string().trim().min(1, "Name is required").max(120),
  email: z.string().trim().toLowerCase().email("Valid email is required"),
  password: z.string().min(8, "Password must be at least 8 characters").max(128),
});

export const POST = withApiHandler(async (request) => {
  const body = await request.json().catch(() => null);
  const parsed = registerSchema.safeParse(body);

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

  const { name, email, password } = parsed.data;

  const existing = await prisma.user.findUnique({
    where: { email },
    select: { id: true },
  });

  if (existing) {
    return NextResponse.json(
      {
        ok: false,
        error: {
          code: "EMAIL_EXISTS",
          message: "An account with this email already exists.",
        },
      },
      { status: 409 }
    );
  }

  const passwordHash = await hashPassword(password);

  const user = await prisma.user.create({
    data: {
      name,
      email,
      passwordHash,
      emailVerified: new Date(),
    },
    select: {
      id: true,
      name: true,
      email: true,
      role: true,
    },
  });

  const response = ok({ user });
  await createDatabaseSessionCookie(user.id, response);
  return response;
});