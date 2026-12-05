"use client";

import { NavbarClient } from "@/components/layout/nav/navbar-client";
import { FooterSection } from "@/components/layout/sections/footer";
import { AppSettingsSync } from "@/components/providers/app-settings-sync";
import { ExperienceSettingsSync } from "@/components/providers/experience-settings-sync";
import { MalReauthProvider } from "@/components/providers/mal-reauth-provider";
import { GlobalDockProvider } from "@/components/layout/dock/global-dock";
import { AppChromeDeferred } from "@/components/layout/app-chrome-deferred";
import { PathnameSync } from "@/components/layout/pathname-sync";
import { Toaster } from "@/components/ui/sonner";
import { isFfsAdminPath } from "@/lib/ffs/ffs-host-paths";
import { Suspense, useState, type ReactNode } from "react";

const AppChromeBody = ({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) => {
  const isFfsAdmin = isFfsAdminPath(pathname);
  const isManifesto = pathname === "/manifesto";
  const isLiveTv = pathname === "/live";

  if (pathname === "/splash") {
    return <main className="flex min-h-0 flex-1 flex-col">{children}</main>;
  }

  if (isFfsAdmin) {
    return (
      <>
        <AppChromeDeferred />
        <div className="w-full flex-1">{children}</div>
        <Toaster />
      </>
    );
  }

  return (
    <>
      <AppChromeDeferred />
      <AppSettingsSync />
      <ExperienceSettingsSync />
      <MalReauthProvider />
      <GlobalDockProvider pathname={pathname}>
        {isManifesto ? null : <NavbarClient />}
        <main
          className={
            isLiveTv
              ? "flex min-h-0 flex-1 flex-col overflow-hidden"
              : "flex min-h-0 flex-1 flex-col"
          }
          style={
            isLiveTv ? { height: "100dvh", maxHeight: "100dvh" } : undefined
          }
        >
          {children}
        </main>
        {isLiveTv ? null : <FooterSection />}
        <Toaster />
      </GlobalDockProvider>
    </>
  );
};

/**
 * The first paint uses the pathname from the request. `usePathname()` suspends
 * in dev, and a fallback of `null` (or of `children`) either hid the page or
 * streamed it once per nested boundary. The sync lives in its own boundary.
 */
export function AppChrome({
  pathname,
  children,
}: {
  pathname: string;
  children: ReactNode;
}) {
  const [path, setPath] = useState(pathname);

  return (
    <>
      <Suspense fallback={null}>
        <PathnameSync onPathname={setPath} />
      </Suspense>
      <AppChromeBody pathname={path}>{children}</AppChromeBody>
    </>
  );
}
