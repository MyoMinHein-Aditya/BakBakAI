import { randomUUID, timingSafeEqual } from "node:crypto";
import { ConflictError, RateLimitError, UnauthorizedError } from "@/lib/errors";
import { prisma } from "@/lib/prisma";
import { hashPassword, verifyPassword } from "@/modules/accounts/password";
import {
  normalizePhone,
  type LoginInput,
  type RegisterInput,
} from "@/modules/accounts/accounts.schema";

export const SESSION_MAX_AGE_SECONDS = 30 * 24 * 60 * 60;

const MAX_FAILED_LOGINS = 5;
const LOCK_WINDOW_MS = 15 * 60 * 1000;
const DUPLICATE_MESSAGE = "An account with this email or phone number already exists";

/** Failed sign-ins per identifier. Held in memory, so it resets when the server restarts. */
const failedLogins = new Map<string, { count: number; resetAt: number }>();

async function createSession(userId: string) {
  const sessionToken = randomUUID() + randomUUID();
  const expires = new Date(Date.now() + SESSION_MAX_AGE_SECONDS * 1000);
  await prisma.session.create({ data: { sessionToken, userId, expires } });
  return { sessionToken, expires };
}

function isSuperAdminEmail(email: string): boolean {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return false;
  const allowlist = (process.env.SUPER_ADMIN_EMAILS ?? "")
    .split(",")
    .map((entry) => entry.trim().toLowerCase())
    .filter(Boolean);
  return allowlist.includes(normalized);
}

export async function registerAccount(input: RegisterInput) {
  if (isSuperAdminEmail(input.email)) {
    throw new UnauthorizedError("Invalid username or password.");
  }
  const existing = await prisma.user.findFirst({
    where: {
      OR: [{ email: { equals: input.email, mode: "insensitive" } }, { phoneE164: input.phone }],
    },
    select: { id: true },
  });
  if (existing) {
    throw new ConflictError(DUPLICATE_MESSAGE);
  }

  const passwordHash = await hashPassword(input.password);
  try {
    const user = await prisma.user.create({
      data: { name: input.name, email: input.email, phoneE164: input.phone, passwordHash },
      select: { id: true, name: true },
    });
    const { ensureUserOrganization } = await import("@/modules/organizations");
    await ensureUserOrganization(user.id, input.name, input.email).catch(() => undefined);
    return { user, session: await createSession(user.id) };
  } catch (error) {
    // Two sign-ups racing for the same email or phone hit the unique index.
    if ((error as { code?: string }).code === "P2002") {
      throw new ConflictError(DUPLICATE_MESSAGE);
    }
    throw error;
  }
}

/** Creates the super admin account the first time its email signs in with SUPER_ADMIN_PASSWORD. */
async function bootstrapSuperAdmin(identifier: string, password: string) {
  const email = (process.env.SUPER_ADMIN_EMAILS ?? "").split(",")[0]?.trim().toLowerCase();
  const expected = process.env.SUPER_ADMIN_PASSWORD;
  if (!email || !expected || identifier.trim().toLowerCase() !== email) {
    return null;
  }
  const given = Buffer.from(password);
  const wanted = Buffer.from(expected);
  if (given.length !== wanted.length || !timingSafeEqual(given, wanted)) {
    return null;
  }
  const passwordHash = await hashPassword(expected);
  return prisma.user.upsert({
    where: { email },
    update: {},
    create: { email, name: "Super Admin", passwordHash, role: "ADMIN" },
    select: { id: true, name: true, role: true, passwordHash: true },
  });
}

export async function loginAccount(
  input: LoginInput,
  options: { portal?: "client" | "super_admin" } = {}
) {
  const portal = options.portal ?? "client";
  const phone = normalizePhone(input.identifier);
  const key = phone ?? input.identifier.toLowerCase();
  if (portal === "client" && !phone && isSuperAdminEmail(key)) {
    throw new UnauthorizedError("Invalid username or password.");
  }
  const attempts = failedLogins.get(key);
  if (attempts && attempts.resetAt > Date.now() && attempts.count >= MAX_FAILED_LOGINS) {
    throw new RateLimitError("Too many attempts. Try again in 15 minutes.");
  }

  let user = await prisma.user.findFirst({
    where: {
      deletedAt: null,
      ...(phone ? { phoneE164: phone } : { email: { equals: key, mode: "insensitive" } }),
    },
    select: { id: true, name: true, role: true, passwordHash: true },
  });
  if (portal === "super_admin" && !user && !phone) {
    user = await bootstrapSuperAdmin(input.identifier, input.password);
  }

  // Hash even when there is no such account, so response time does not reveal which exist.
  const isValid = user?.passwordHash
    ? await verifyPassword(input.password, user.passwordHash)
    : (await hashPassword(input.password), false);

  const roleAllowed =
    user &&
    (portal === "super_admin" ? user.role === "ADMIN" : user.role !== "ADMIN");

  if (!user || !isValid || !roleAllowed) {
    const isExpired = !attempts || attempts.resetAt <= Date.now();
    failedLogins.set(key, {
      count: isExpired ? 1 : attempts.count + 1,
      resetAt: isExpired ? Date.now() + LOCK_WINDOW_MS : attempts.resetAt,
    });
    throw new UnauthorizedError("Invalid username or password.");
  }

  failedLogins.delete(key);
  return { user: { id: user.id, name: user.name, role: user.role }, session: await createSession(user.id) };
}
