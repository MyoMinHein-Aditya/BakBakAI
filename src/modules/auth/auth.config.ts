import { PrismaAdapter } from "@auth/prisma-adapter";
import NextAuth, { type NextAuthConfig, type Session } from "next-auth";
import Google from "next-auth/providers/google";
import { getServerEnv } from "@/config/env";
import { prisma } from "@/infrastructure/database/prisma";
import { mapPrismaRoleToAuthRole, type AuthRole } from "@/modules/auth/auth.types";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      role: AuthRole;
      email: string | null;
      name: string | null;
      image: string | null;
    };
  }

  interface User {
    role?: string;
    deletedAt?: Date | null;
  }
}

/**
 * Builds the Auth.js v5 configuration lazily at request time so build-time
 * module imports never require runtime secrets.
 */
export function buildAuthConfig(): NextAuthConfig {
  const env = getServerEnv();
  const isProduction = env.NODE_ENV === "production";
  const sessionMaxAgeSeconds = 30 * 24 * 60 * 60;
  const sessionUpdateAgeSeconds = 24 * 60 * 60;

  return {
    adapter: PrismaAdapter(prisma),
    secret: env.AUTH_SECRET,
    useSecureCookies: isProduction,
    session: {
      strategy: "database",
      maxAge: sessionMaxAgeSeconds,
      updateAge: sessionUpdateAgeSeconds,
    },
    cookies: {
      sessionToken: {
        name: isProduction
          ? "__Secure-authjs.session-token"
          : "authjs.session-token",
        options: {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          secure: isProduction,
          maxAge: sessionMaxAgeSeconds,
        },
      },
    },
    pages: {
      signIn: "/login.html",
    },
    providers: [
      ...(env.AUTH_GOOGLE_ID && env.AUTH_GOOGLE_SECRET
        ? [
            Google({
              clientId: env.AUTH_GOOGLE_ID,
              clientSecret: env.AUTH_GOOGLE_SECRET,
            }),
          ]
        : []),
    ],
    callbacks: {
      signIn({ user }) {
        return user.deletedAt == null;
      },
      session({ session, user }) {
        if (!user || user.deletedAt != null) {
          return {
            ...session,
            user: undefined as unknown as Session["user"],
          };
        }

        return {
          ...session,
          user: {
            id: user.id,
            role: mapPrismaRoleToAuthRole(user.role),
            email: user.email ?? null,
            name: user.name ?? null,
            image: user.image ?? null,
          },
        };
      },
    },
  };
}

export const { handlers, auth, signIn, signOut } = NextAuth(() => buildAuthConfig());
