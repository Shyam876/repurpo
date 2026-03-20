import NextAuth from "next-auth";
import Google from "next-auth/providers/google";
import Credentials from "next-auth/providers/credentials";
import { PrismaAdapter } from "@auth/prisma-adapter";
import { prisma } from "@/lib/db";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import type { NextAuthConfig } from "next-auth";

export const config = {
  adapter: PrismaAdapter(prisma),
  providers: [
    Google({
      clientId: process.env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: process.env.GOOGLE_CLIENT_SECRET ?? "",
      authorization: {
        params: {
          // Always request YouTube readonly scope on Google sign-in for MVP.
          // Manual email/password signups do not use this flow.
          scope: `openid email profile https://www.googleapis.com/auth/youtube.readonly`,
          access_type: "offline",
          prompt: "consent",
          include_granted_scopes: "true",
        },
      },
    }),
    Credentials({
      credentials: {
        email: { label: "Email", type: "email" },
        password: { label: "Password", type: "password" },
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;
        const email = (credentials.email as string).trim().toLowerCase();
        const user = await prisma.user.findUnique({
          where: { email },
        });
        if (!user?.passwordHash) return null;
        const ok = await bcrypt.compare(
          credentials.password as string,
          user.passwordHash
        );
        if (!ok) return null;
        return {
          id: user.id,
          email: user.email,
          name: user.name,
          image: user.image,
        };
      },
    }),
  ],
  session: {
    strategy: "jwt",
    maxAge: 30 * 24 * 60 * 60, // 30 days
    updateAge: 24 * 60 * 60, // 24 hours
  },
  callbacks: {
    async signIn({ user, account }) {
      // This runs during `/api/auth/callback/google`, so we can persist the
      // YouTube connection even if our separate connect callback redirect
      // is not being called.
      if (account?.provider !== "google") return true;
      const emailRaw = (user as { email?: string | null }).email;
      const email = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : null;
      if (!email) return true;

      // NextAuth's `user.id` is often the provider's subject id, not your Prisma `User.id`.
      // Resolve the app user by email so foreign keys (CreatorYoutubeConnection.userId -> User.id) are valid.
      const appUser = await prisma.user.upsert({
        where: { email },
        update: {
          name: (user as { name?: string | null }).name ?? undefined,
          image: (user as { image?: string | null }).image ?? undefined,
        },
        create: {
          email,
          name: (user as { name?: string | null }).name ?? null,
          image: (user as { image?: string | null }).image ?? null,
        },
        select: { id: true },
      });

      const userId = appUser.id;

      const youtubeScope = "https://www.googleapis.com/auth/youtube.readonly";
      const scopeStr = typeof account.scope === "string" ? account.scope : null;
      const hasYoutubeScope = scopeStr
        ? scopeStr.toLowerCase().includes(youtubeScope.toLowerCase())
        : false;

      const accessToken = (account as { access_token?: string | null }).access_token ?? null;
      const refreshToken = (account as { refresh_token?: string | null }).refresh_token ?? null;

      const tokenStatus: "valid" | "missing_refresh" | "needs_reauth" = !hasYoutubeScope
        ? "needs_reauth"
        : refreshToken != null && refreshToken !== ""
          ? "valid"
          : "missing_refresh";

      try {
        console.log("[auth/signIn google] upserting CreatorYoutubeConnection", {
          userId,
          hasYoutubeScope,
          tokenStatus,
          hasAccessToken: Boolean(accessToken),
          hasRefreshToken: Boolean(refreshToken),
        });

        const connection = await prisma.creatorYoutubeConnection.upsert({
          where: { userId },
          create: {
            userId,
            accessToken,
            refreshToken,
            tokenExpiresAt: account.expires_at ? Number(account.expires_at) : null,
            scope: scopeStr ?? null,
            tokenStatus,
            connectedAt: new Date(),
          },
          update: {
            accessToken,
            refreshToken,
            tokenExpiresAt: account.expires_at ? Number(account.expires_at) : null,
            scope: scopeStr ?? null,
            tokenStatus,
          },
          select: { id: true },
        });

        // If the OAuth "connect/callback" endpoint isn't being reached,
        // we still want a ChannelScrapeJob row so downstream scraping
        // can be triggered deterministically.
        await prisma.channelScrapeJob.create({
          data: {
            userId,
            connectionId: connection.id,
            youtubeChannelId: null,
            status: "queued",
            progress: 0,
          },
        });
      } catch (err) {
        // Never block login on connection persistence.
        console.error("[auth/signIn google] failed to upsert CreatorYoutubeConnection:", err);
      }

      return true;
    },
    async jwt({ token, user }) {
      if (user) {
        const emailRaw = (user as { email?: string | null }).email;
        const email = typeof emailRaw === "string" ? emailRaw.trim().toLowerCase() : null;
        if (email) {
          const appUser = await prisma.user.findUnique({
            where: { email },
            select: { id: true },
          });
          token.id = (appUser?.id ?? (user as { id?: string }).id ?? token.sub) as string;
        } else {
          token.id = ((user as { id?: string }).id ?? token.sub) as string;
        }
      }
      return token;
    },
    session({ session, token }) {
      if (session.user) {
        session.user.id = (token.id as string) ?? token.sub ?? "";
      }
      return session;
    },
    authorized({ request, auth }) {
      const pathname = request.nextUrl.pathname;
      const isProtected =
        pathname.startsWith("/dashboard") || pathname.startsWith("/project/");
      if (isProtected && !auth) {
        const loginUrl = new URL("/login", request.url);
        loginUrl.searchParams.set("callbackUrl", pathname);
        return NextResponse.redirect(loginUrl);
      }
      return true;
    },
  },
  pages: {
    signIn: "/login",
  },
  trustHost: true,
} satisfies NextAuthConfig;

export const { handlers, auth, signIn, signOut } = NextAuth(config);
