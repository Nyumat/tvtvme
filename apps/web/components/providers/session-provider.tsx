"use client";

import type { Session } from "next-auth";
import { SessionProvider, useSession } from "next-auth/react";
import { ReactNode, useEffect } from "react";

import { setClientSession } from "@/lib/auth/client-session";

interface AuthSessionProviderProps {
  children: ReactNode;
  session?: Session | null;
}

const SessionSnapshotSync = () => {
  const { data, status } = useSession();

  useEffect(() => {
    if (status === "loading") {
      return;
    }
    setClientSession(data ?? null);
  }, [data, status]);

  return null;
};

export const AuthSessionProvider = ({
  children,
  session,
}: AuthSessionProviderProps) => {
  return (
    // `session` is seeded from the server (RootLayout calls `auth()`), including
    // an explicit `null` for signed-out users. NextAuth treats a defined value
    // (even null) as "already checked" and skips the client
    // `/api/auth/session` fetch — which otherwise broadcasts and refetches,
    // producing several duplicate session requests per page load.
    <SessionProvider session={session} refetchOnWindowFocus={false}>
      <SessionSnapshotSync />
      {children}
    </SessionProvider>
  );
};
