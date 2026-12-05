"use client";

import {
  useFeatureFlags,
  useFeatureFlagsReady,
} from "@/components/providers/feature-flags-provider";
import { SiteNav } from "@/components/layout/site-nav";
import { SiteNavDesktop } from "@/components/layout/site-nav-desktop";
import { AnniversaryBanner } from "@/components/layout/anniversary-banner";
import { Button } from "@/components/ui/button";
import { useDetailRouteParentOverride } from "@/lib/stores/detail-route-store";
import { loginHref } from "@/lib/auth/callback-url";
import { navigateToHref, navigateBack } from "@/lib/view-transitions";
import { cn } from "@/lib/utils";
import { ChevronLeft, Search, UserRound } from "lucide-react";
import Link from "next/link";
import { useSession } from "next-auth/react";
import type { Session } from "next-auth";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useEffect } from "react";
import { BackButton } from "../../ui/back-button";
import {
  navMobileMenuClassName,
  navbarActionButtonClassName,
  navbarActionIconClassName,
} from "./navbar-action-button";
import { NavbarAuthSlot } from "./navbar-auth-slot";
import { NavbarMobileNavigation } from "./navbar-mobile-navigation";
import { UserAvatar } from "./user-avatar";

const SITE_HEADER_VIEW_TRANSITION = {
  viewTransitionName: "site-header",
} as const;

/** Full-bleed bar. Logo and actions sit at the viewport edges, not inside the 1120px content column. */
const navbarRowClassName = "flex w-full items-center px-4 sm:px-5";

const DETAIL_PARENT_ROUTES: Array<{
  pattern: RegExp;
  parent: string;
}> = [
  { pattern: /^\/movies\/[^/]+(?:\/.*)?$/, parent: "/movies" },
  { pattern: /^\/tvshows\/[^/]+(?:\/.*)?$/, parent: "/tvshows" },
  { pattern: /^\/anime\/[^/]+(?:\/.*)?$/, parent: "/anime" },
  { pattern: /^\/person\/[^/]+(?:\/.*)?$/, parent: "/people" },
  {
    pattern: /^\/collection\/[^/]+(?:\/.*)?$/,
    parent: "/movies",
  },
  { pattern: /^\/watch\/[^/]+(?:\/.*)?$/, parent: "/" },
];

const getDetailRouteConfig = (pathname: string) =>
  DETAIL_PARENT_ROUTES.find(({ pattern }) => pattern.test(pathname));

const isAuthRoute = (pathname: string) =>
  pathname === "/login" || pathname.startsWith("/login/");

const NavbarClientInner = () => {
  const { data: sessionData } = useSession();
  const session = sessionData ?? null;
  const { liveTvEnabled } = useFeatureFlags();
  const isCatalogRoute = (pathname: string) => {
    const patterns = [
      /^\/$/,
      /^\/movies(?:\/(?:browse|now-playing|popular|top-rated|upcoming))?$/,
      /^\/tvshows(?:\/(?:airing-today|browse|on-the-air|popular|top-rated))?$/,
      /^\/anime$/,
      ...(liveTvEnabled ? [/^\/live$/] : []),
      /^\/trending(?:\/(?:movie|people|tv))?$/,
      /^\/providers\/[^/]+$/,
      /^\/browse\/(?:country|genre)\/[^/]+$/,
      /^\/people\/popular$/,
      /^\/search$/,
    ];
    return patterns.some((pattern) => pattern.test(pathname));
  };

  const pathname = usePathname();
  const router = useRouter();
  const onAuthRoute = isAuthRoute(pathname);
  const isFeedbackRoute = pathname === "/feedback";
  const isSettingsRoute = pathname.startsWith("/settings");
  const detailRouteConfig = getDetailRouteConfig(pathname);
  const parentRouteOverride = useDetailRouteParentOverride(pathname);
  const isTransparentHeaderRoute =
    isCatalogRoute(pathname) || onAuthRoute || isSettingsRoute;
  const headerPositionClassName = isTransparentHeaderRoute
    ? "absolute"
    : "relative";

  useSearchNavigationShortcut();

  if (detailRouteConfig) {
    return (
      <DetailPageActions
        parentRoute={parentRouteOverride ?? detailRouteConfig.parent}
        session={session}
      />
    );
  }

  return (
    <header
      style={SITE_HEADER_VIEW_TRANSITION}
      className={cn(
        headerPositionClassName,
        "top-0 z-50 w-full bg-transparent",
      )}
    >
      {!onAuthRoute && <AnniversaryBanner />}
      <div
        className={cn(
          navbarRowClassName,
          "min-h-16 gap-2 md:min-h-20 lg:gap-3",
        )}
      >
        {!onAuthRoute ? (
          <div className="flex shrink-0 items-center gap-1 lg:gap-2">
            {isFeedbackRoute ? (
              <Button
                variant="ghost"
                size="icon"
                className={cn(navbarActionButtonClassName, "shrink-0")}
                aria-label="Go back"
                onClick={() => navigateBack(router, "/")}
              >
                <ChevronLeft className="size-6" strokeWidth={2.5} />
              </Button>
            ) : (
              <BackButton />
            )}
            <SiteNav />
          </div>
        ) : null}

        <div className="min-w-0 flex-1" />

        <div className="ml-auto flex items-center gap-3">
          <Suspense fallback={null}>
            <SiteNavDesktop triggerClassName={navbarActionButtonClassName} />
          </Suspense>
          <Button
            variant="ghost"
            size="icon"
            className={cn(navbarActionButtonClassName, "hidden md:inline-flex")}
            asChild
          >
            <Link href="/search" aria-label="Search">
              <Search
                className={navbarActionIconClassName}
                strokeWidth={1.75}
              />
            </Link>
          </Button>

          <div className="flex">
            <NavbarAuthSlot />
          </div>
          <div className={cn("flex shrink-0", navMobileMenuClassName)}>
            <NavbarMobileNavigation session={session}>
              <MobileSearchLink />
            </NavbarMobileNavigation>
          </div>
        </div>
      </div>
    </header>
  );
};

export const NavbarClient = () => (
  <Suspense fallback={null}>
    <NavbarClientInner />
  </Suspense>
);

const useSearchNavigationShortcut = () => {
  const router = useRouter();
  const pathname = usePathname();
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        pathname === "/search" ||
        event.key.toLowerCase() !== "k" ||
        (!event.metaKey && !event.ctrlKey)
      ) {
        return;
      }

      event.preventDefault();
      navigateToHref(router, "/search");
    };

    document.addEventListener("keydown", handleKeyDown);
    return () => document.removeEventListener("keydown", handleKeyDown);
  }, [pathname, router]);
};

const DetailPageActions = ({
  parentRoute,
  session,
}: {
  parentRoute: string;
  session: Session | null;
}) => {
  const router = useRouter();
  const pathname = usePathname();
  const { authEnabled } = useFeatureFlags();
  const flagsReady = useFeatureFlagsReady();
  const { status } = useSession();

  const handleBack = () => {
    navigateBack(router, parentRoute);
  };

  return (
    <header
      style={SITE_HEADER_VIEW_TRANSITION}
      className="absolute top-0 z-50 w-full bg-transparent"
    >
      <AnniversaryBanner />
      <div className={cn(navbarRowClassName, "min-h-14 justify-between py-6")}>
        <Button
          variant="ghost"
          size="icon"
          className={cn(navbarActionButtonClassName, "shrink-0")}
          aria-label="Go back"
          onClick={handleBack}
        >
          <ChevronLeft className="size-6" strokeWidth={2.5} />
        </Button>

        <div className="ml-auto flex items-center gap-3">
          <Suspense fallback={null}>
            <SiteNavDesktop triggerClassName={navbarActionButtonClassName} />
          </Suspense>
          <Button
            variant="ghost"
            size="icon"
            className={navbarActionButtonClassName}
            asChild
          >
            <Link href="/search" aria-label="Search">
              <Search
                className={navbarActionIconClassName}
                strokeWidth={1.75}
              />
            </Link>
          </Button>

          <div className={cn("flex shrink-0", navMobileMenuClassName)}>
            <NavbarMobileNavigation session={session}>
              <MobileSearchLink />
            </NavbarMobileNavigation>
          </div>

          {session ? (
            <UserAvatar session={session} />
          ) : status === "loading" && flagsReady && authEnabled ? (
            <div
              className={cn(
                navbarActionButtonClassName,
                "inline-flex size-9 shrink-0",
              )}
              aria-hidden
            />
          ) : flagsReady && authEnabled ? (
            <Button
              asChild
              variant="ghost"
              size="icon"
              className={navbarActionButtonClassName}
            >
              <Link href={loginHref(pathname)} aria-label="Sign in">
                <UserRound
                  className={navbarActionIconClassName}
                  strokeWidth={1.75}
                />
              </Link>
            </Button>
          ) : null}
        </div>
      </div>
    </header>
  );
};

function MobileSearchLink({
  onAfterNavigation,
}: {
  onAfterNavigation?: () => void;
}) {
  return (
    <Link
      href="/search"
      onClick={onAfterNavigation}
      className="flex h-11 w-full items-center gap-3 rounded-md border border-white/15 bg-black/40 px-4 text-sm text-muted-foreground transition-colors hover:bg-white/15"
      aria-label="Open search"
    >
      <Search className="size-4 shrink-0" aria-hidden />
      Search movies, TV, and anime...
    </Link>
  );
}
