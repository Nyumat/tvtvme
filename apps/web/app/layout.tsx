import { PasskeyGate } from "@/components/auth/passkey-gate";
import { PasskeySignalSync } from "@/components/providers/passkey-signal-sync";
import { ApiFetchBootstrap } from "@/components/providers/api-fetch-bootstrap";
import { HiddenViewTransitionBootstrap } from "@/components/providers/hidden-view-transition-bootstrap";
import { CapWarmup } from "@/components/cap/cap-warmup";
import { JsonLdScript } from "@/components/seo/json-ld-script";
import { buildWebsiteStructuredData } from "@/lib/seo/structured-data";
import { AppChrome } from "@/components/layout/app-chrome";
import { RouteScrollResetGate } from "@/components/layout/route-scroll-reset-gate";
import { RouteLoadingBoundary } from "@/components/view-transitions/route-loading-boundary";
import { FramerPageShell } from "@/components/view-transitions/framer-page-shell";
import { ViewTransitionProvider } from "@/components/view-transitions/view-transition-provider";
import { AdblockGateProvider } from "@/components/providers/adblock-gate-provider";
import { AuthSessionProvider } from "@/components/providers/session-provider";
import { getServerSession } from "@/lib/auth/server-session";
import { TooltipProvider } from "@/components/ui/tooltip";
import { QueryProvider } from "@/lib/query-client";
import { cn, validateEnv } from "@/lib/utils";
import type { Metadata } from "next";
import { Manrope } from "next/font/google";
import { headers } from "next/headers";
import Script from "next/script";
import { Suspense } from "react";
import "./globals.css";
import {
  DEFAULT_DESCRIPTION,
  SITE_NAME,
  SITE_TAGLINE,
  SITE_URL,
  UMAMI_URL,
  UMAMI_WEBSITE_ID,
} from "@/lib/constants";
import {
  DEFAULT_OG_IMAGE,
  DEFAULT_OG_IMAGE_TYPE,
  OG_IMAGE_SIZE,
} from "@/lib/seo/constants";
import { FeatureFlagsProvider } from "@/components/providers/feature-flags-provider";
import { getShellSiteFlags } from "@/lib/flags/site-flags-server";
import { RequestCatalogCardStyle } from "@/components/providers/request-catalog-card-style";
import { StorageHydrationProvider } from "@/components/providers/storage-hydration-provider";
import { getCdnOrigin } from "@/lib/cdn";

const manrope = Manrope({
  subsets: ["latin"],
  weight: "variable",
  variable: "--font-manrope",
  display: "swap",
});

if (process.env.NODE_ENV !== "production") {
  validateEnv();
}

// The root layout reads the session cookie to seed `SessionProvider`, which
// cannot be prerendered into the static shell. Opt this segment out of instant
// navigation validation so the authenticated shell blocks on the server instead
// of the client fetching `/api/auth/session`. Placed on the root because the
// session-providing layout is shared by every route.
export const instant = false;

export const metadata: Metadata = {
  metadataBase: new URL(`${SITE_URL}/`),
  title: `${SITE_NAME} | ${SITE_TAGLINE}`,
  description: DEFAULT_DESCRIPTION,
  icons: {
    icon: [
      { url: "/favicon.ico?v=2", type: "image/x-icon" },
      { url: "/icon.png?v=2", sizes: "256x256", type: "image/png" },
    ],
    shortcut: "/favicon.ico?v=2",
    apple: [
      {
        url: "/apple-touch-icon.png?v=2",
        sizes: "180x180",
        type: "image/png",
      },
      {
        url: "/apple-touch-icon-120x120.png?v=2",
        sizes: "120x120",
        type: "image/png",
      },
    ],
  },
  openGraph: {
    type: "website",
    url: SITE_URL,
    siteName: SITE_NAME,
    title: `${SITE_NAME} | ${SITE_TAGLINE}`,
    description: DEFAULT_DESCRIPTION,
    images: [
      {
        url: DEFAULT_OG_IMAGE,
        width: OG_IMAGE_SIZE.width,
        height: OG_IMAGE_SIZE.height,
        type: DEFAULT_OG_IMAGE_TYPE,
        alt: `${SITE_NAME} | ${SITE_TAGLINE}`,
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    title: `${SITE_NAME} | ${SITE_TAGLINE}`,
    description: DEFAULT_DESCRIPTION,
    images: [DEFAULT_OG_IMAGE],
  },
};

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  // Independent shell reads must not form a request-time waterfall.
  const [siteFlags, session, requestHeaders] = await Promise.all([
    getShellSiteFlags(),
    getServerSession(),
    headers(),
  ]);
  const pathname = requestHeaders.get("x-pathname") ?? "/";
  const defaultCatalogCardStyle = siteFlags.experienceDefaults.catalogCardStyle;
  const defaultAmbientGlow =
    siteFlags.ambientGlowEnabled && siteFlags.experienceDefaults.ambientGlow
      ? "1"
      : "0";

  return (
    <html
      lang="en"
      data-catalog-card-style={defaultCatalogCardStyle}
      data-ambient-glow={defaultAmbientGlow}
      className={cn(manrope.variable, "dark")}
      suppressHydrationWarning
    >
      <head>
        <link
          rel="preload"
          as="image"
          href="/nyumat-n.png"
          fetchPriority="high"
        />
        {getCdnOrigin() ? (
          <link
            rel="preconnect"
            href={getCdnOrigin()}
            crossOrigin="anonymous"
          />
        ) : null}
        <Script
          id="nf-admin-root"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: `(function(){try{var p=location.pathname;var h=location.hostname;if(p==='/ffs'||p.indexOf('/ffs/')===0||h.indexOf('ffs.')===0){document.documentElement.classList.add('ffs-admin-root');}}catch(e){}})();`,
          }}
        />
        <Script
          id="nf-scroll-restoration"
          strategy="beforeInteractive"
          dangerouslySetInnerHTML={{
            __html: "history.scrollRestoration='manual'",
          }}
        />
        {process.env.NODE_ENV === "production" && (
          <>
            <Script
              id="umami-recorder-sample"
              strategy="afterInteractive"
              dangerouslySetInnerHTML={{
                __html: `(function(){try{if(Math.random()>=0.05)return;var s=document.createElement('script');s.defer=true;s.src=${JSON.stringify(`${UMAMI_URL}/recorder.js`)};s.dataset.websiteId=${JSON.stringify(UMAMI_WEBSITE_ID)};document.head.appendChild(s);}catch(e){}})();`,
              }}
            />
            <Script
              defer
              src={`${UMAMI_URL}/script.js`}
              data-website-id={UMAMI_WEBSITE_ID}
              strategy="afterInteractive"
            />
          </>
        )}
      </head>
      <body className={cn("flex min-h-dvh flex-col bg-background font-sans")}>
        <JsonLdScript data={buildWebsiteStructuredData()} />
        <ApiFetchBootstrap />
        <HiddenViewTransitionBootstrap />
        <Suspense fallback={null}>
          <CapWarmup />
        </Suspense>
        <Suspense fallback={null}>
          <RouteScrollResetGate />
        </Suspense>
        <QueryProvider>
          <FeatureFlagsProvider initialFlags={siteFlags}>
            <AuthSessionProvider session={session}>
              <PasskeySignalSync />
              <PasskeyGate>
                <StorageHydrationProvider />
                <TooltipProvider>
                  <AdblockGateProvider>
                    <AppChrome pathname={pathname}>
                      <ViewTransitionProvider>
                        <RequestCatalogCardStyle
                          fallback={defaultCatalogCardStyle}
                          locked={
                            siteFlags.experienceDefaults.lockCatalogCardStyle
                          }
                        >
                          <RouteLoadingBoundary>
                            <FramerPageShell pathname={pathname}>
                              {children}
                            </FramerPageShell>
                          </RouteLoadingBoundary>
                        </RequestCatalogCardStyle>
                      </ViewTransitionProvider>
                    </AppChrome>
                  </AdblockGateProvider>
                </TooltipProvider>
              </PasskeyGate>
            </AuthSessionProvider>
          </FeatureFlagsProvider>
        </QueryProvider>
      </body>
    </html>
  );
}
