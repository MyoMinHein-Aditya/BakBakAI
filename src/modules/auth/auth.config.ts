import { PrismaAdapter } from "@auth/prisma-adapter";
import NextAuth, { type NextAuthConfig, type Session } from "next-auth";
import Google from "next-auth/providers/google";
import { getServerEnv } from "@/config/env";
import { prisma } from "@/lib/prisma";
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
  // Only enable __Secure- / Secure cookies when Auth.js is actually served over HTTPS.
  // `next start` runs with NODE_ENV=production even on http://localhost:3000, which otherwise
  // causes browsers on plain HTTP to drop the PKCE/state cookies (InvalidCheck: pkceCodeVerifier).
  const useSecureCookies = env.AUTH_URL
    ? env.AUTH_URL.startsWith("https://")
    : isProduction;
  const sessionMaxAgeSeconds = 30 * 24 * 60 * 60;
  const sessionUpdateAgeSeconds = 24 * 60 * 60;

  const baseAdapter = PrismaAdapter(prisma);
  const adapter: NextAuthConfig["adapter"] = {
    ...baseAdapter,
    async getUserByEmail(email) {
      return baseAdapter.getUserByEmail!(email.trim().toLowerCase());
    },
    async createUser(data) {
      return baseAdapter.createUser!({
        ...data,
        email: data.email ? data.email.trim().toLowerCase() : data.email,
      });
    },
  };

  const googleClientId = env.AUTH_GOOGLE_ID?.trim();
  const googleClientSecret = env.AUTH_GOOGLE_SECRET?.trim();
  const hasGoogleCredentials =
    Boolean(googleClientId && googleClientSecret) &&
    !googleClientId!.startsWith("replace-with-") &&
    !googleClientSecret!.startsWith("replace-with-");

  return {
    adapter,
    secret: env.AUTH_SECRET,
    trustHost: true,
    useSecureCookies,
    pages: {
      signIn: "/signin",
      error: "/signin",
    },
    session: {
      strategy: "database",
      maxAge: sessionMaxAgeSeconds,
      updateAge: sessionUpdateAgeSeconds,
    },
    cookies: {
      sessionToken: {
        name: useSecureCookies
          ? "__Secure-authjs.session-token"
          : "authjs.session-token",
        options: {
          httpOnly: true,
          sameSite: "lax",
          path: "/",
          secure: useSecureCookies,
          maxAge: sessionMaxAgeSeconds,
        },
      },
    },
    providers: hasGoogleCredentials
      ? [
          Google({
            clientId: googleClientId!,
            clientSecret: googleClientSecret!,
            // Safe because Google verifies email ownership and signIn() checks email_verified + exact match.
            allowDangerousEmailAccountLinking: true,
          }),
        ]
      : [],
    events: {
      async createUser({ user }) {
        if (user.id) {
          const { ensureUserOrganization } = await import("@/modules/organizations");
          await ensureUserOrganization(user.id, user.name, user.email).catch(() => undefined);
        }
      },
    },
    callbacks: {
      signIn({ user, account, profile }) {
        if (account?.provider === "google") {
          const emailVerified = (profile as { email_verified?: boolean } | undefined)?.email_verified;
          if (emailVerified === false) {
            return false;
          }
          if (user?.email && profile?.email) {
            const userEmail = user.email.trim().toLowerCase();
            const profileEmail = profile.email.trim().toLowerCase();
            if (userEmail !== profileEmail) {
              return false;
            }
          }
          const candidateEmail = (profile?.email ?? user?.email ?? "").trim().toLowerCase();
          const superAdminEmails = (process.env.SUPER_ADMIN_EMAILS ?? "")
            .split(",")
            .map((e) => e.trim().toLowerCase())
            .filter(Boolean);
          if (
            (candidateEmail && superAdminEmails.includes(candidateEmail)) ||
            (user as { role?: string } | undefined)?.role === "ADMIN"
          ) {
            return "/signin?error=InvalidCredentials";
          }
        }
        return true;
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
