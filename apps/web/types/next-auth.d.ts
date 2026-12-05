import type { DefaultSession } from "next-auth";

declare module "next-auth" {
  interface Session {
    user: {
      id: string;
      requiresPasskey?: boolean;
    } & DefaultSession["user"];
  }
}

declare module "next-auth/jwt" {
  interface JWT {
    developmentAccount?: boolean;
    uid?: string;
    emailPasskeyEnrollmentRequired?: boolean;
    profileHydrated?: boolean;
    requiresPasskey?: boolean;
    passkeyCheckedAt?: number;
  }
}
