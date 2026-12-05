"use client";

import {
  navBrowseMenuClassName,
  navbarActionButtonClassName,
  navbarActionIconClassName,
} from "@/components/layout/nav/navbar-action-button";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { useFeatureFlags } from "@/components/providers/feature-flags-provider";
import { getNavigationItems } from "@/lib/navigation";
import { useDetailRouteParentOverride } from "@/lib/stores/detail-route-store";
import { getNavIcon, isInNavGroup, toTitleCase } from "@/lib/nav/browse";
import { cn } from "@/lib/utils";
import { Check, LayoutGrid, Settings, type LucideIcon } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Suspense, useCallback, useEffect, useRef } from "react";

interface SiteNavDesktopProps {
  triggerClassName?: string;
}

const menuItemShellClassName =
  "cursor-pointer rounded-none p-0 focus:bg-white/[0.06] focus:text-inherit focus-visible:underline focus-visible:underline-offset-4";

const browseCellClassName = (isActive: boolean) =>
  cn(
    "group relative flex h-20 w-full flex-col items-center justify-center gap-1.5 p-2 text-center text-white outline-hidden transition-colors duration-150",
    "hover:bg-white/[0.06] data-[highlighted]:bg-white/[0.06]",
    isActive && "bg-primary/10 text-primary",
  );

const browseWideClassName = (isActive: boolean) =>
  cn(
    "group flex h-12 w-full items-center justify-between px-3.5 text-left text-white outline-hidden transition-colors duration-150",
    "hover:bg-white/[0.06] data-[highlighted]:bg-white/[0.06]",
    isActive && "bg-primary/10 text-primary",
  );

const browseIconAssets: Partial<Record<string, string>> = {
  Movies: "movies",
  "TV Shows": "tv-shows",
  Anime: "anime",
  "Live TV": "live-tv",
  People: "people",
  Collections: "collections",
  Trending: "trending",
  Settings: "settings",
};

const BrowseIcon = ({
  icon: Icon,
  title,
}: {
  icon: LucideIcon;
  title: string;
}) => {
  const asset = browseIconAssets[title];

  return asset ? (
    <Image
      src={`/icons/browse-3d/${asset}.webp`}
      alt=""
      width={36}
      height={36}
      unoptimized
      draggable={false}
      className="size-9 shrink-0 object-contain"
    />
  ) : (
    <Icon
      aria-hidden="true"
      className="size-9 shrink-0 text-white/80"
      strokeWidth={1.8}
    />
  );
};

const useRoutePrefetchOnHover = () => {
  const router = useRouter();
  const timeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const schedulePrefetch = useCallback(
    (href: string) => {
      if (timeoutRef.current) return;
      timeoutRef.current = setTimeout(() => {
        timeoutRef.current = null;
        router.prefetch(href);
      }, 120);
    },
    [router],
  );

  const cancelPrefetch = useCallback(() => {
    if (!timeoutRef.current) return;
    clearTimeout(timeoutRef.current);
    timeoutRef.current = null;
  }, []);

  useEffect(() => cancelPrefetch, [cancelPrefetch]);

  return { schedulePrefetch, cancelPrefetch };
};

const navLinkPrefetch = (href: string): true | undefined =>
  href === "/live" ? undefined : true;

const routePrefetchHandlers = (
  href: string,
  schedulePrefetch: (href: string) => void,
  cancelPrefetch: () => void,
) => {
  if (href === "/live") {
    return {};
  }

  return {
    onPointerEnter: () => schedulePrefetch(href),
    onPointerLeave: cancelPrefetch,
    onFocus: () => schedulePrefetch(href),
    onBlur: cancelPrefetch,
  };
};

const SiteNavDesktopInner = ({ triggerClassName }: SiteNavDesktopProps) => {
  const flags = useFeatureFlags();
  const navigationItems = getNavigationItems(flags.liveTvEnabled);
  const pathname = usePathname();
  const parentRouteOverride = useDetailRouteParentOverride(pathname);
  const activeItem = navigationItems.find((item) =>
    isInNavGroup(pathname, item, parentRouteOverride),
  );
  const isSettingsActive = pathname.startsWith("/settings");

  const isWide = (title: string) =>
    ["people", "collections", "trending"].includes(title.toLowerCase());
  const gridItems = navigationItems.filter((item) => !isWide(item.title));
  const wideItems = navigationItems.filter((item) => isWide(item.title));
  const totalRows = Math.ceil(gridItems.length / 2);
  const { schedulePrefetch, cancelPrefetch } = useRoutePrefetchOnHover();

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          type="button"
          id="browse-menu-trigger"
          suppressHydrationWarning
          aria-label="Browse"
          className={cn(
            navbarActionButtonClassName,
            triggerClassName,
            navBrowseMenuClassName,
            "focus-visible:outline-hidden focus-visible:ring-2",
            "data-[state=open]:border-white/25 data-[state=open]:bg-white/10 data-[state=open]:text-white data-[state=open]:ring-white/20",
          )}
        >
          <LayoutGrid
            className={navbarActionIconClassName}
            strokeWidth={1.75}
          />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        sideOffset={8}
        className={cn(
          "w-[300px] overflow-hidden rounded-2xl border-white/12 bg-black/90 p-0 text-white shadow-2xl shadow-black/80 backdrop-blur-2xl",
          "data-[side=bottom]:slide-in-from-top-1",
        )}
      >
        <div className="grid grid-cols-2">
          {gridItems.map((item, index) => {
            const Icon = getNavIcon(item);
            const isActive = item.title === activeItem?.title;
            const col = index % 2;
            const row = Math.floor(index / 2);
            const spansRow =
              gridItems.length % 2 === 1 && index === gridItems.length - 1;

            return (
              <DropdownMenuItem
                key={item.title}
                asChild
                className={menuItemShellClassName}
              >
                <Link
                  href={item.href}
                  aria-current={isActive ? "page" : undefined}
                  prefetch={navLinkPrefetch(item.href)}
                  {...routePrefetchHandlers(
                    item.href,
                    schedulePrefetch,
                    cancelPrefetch,
                  )}
                  className={cn(
                    browseCellClassName(isActive),
                    spansRow && "col-span-2",
                    col === 0 && !spansRow && "border-r border-white/10",
                    row < totalRows - 1 && "border-b border-white/10",
                  )}
                >
                  <div className="flex items-center justify-center">
                    <BrowseIcon icon={Icon} title={item.title} />
                    {isActive ? (
                      <Check
                        className="absolute right-3 top-3 size-3 shrink-0 text-primary"
                        strokeWidth={2}
                      />
                    ) : null}
                  </div>
                  <span
                    className={cn(
                      "text-sm font-semibold tracking-tight",
                      isActive ? "text-primary" : "text-white",
                    )}
                  >
                    {toTitleCase(item.title)}
                  </span>
                </Link>
              </DropdownMenuItem>
            );
          })}
        </div>

        {wideItems.map((item) => {
          const Icon = getNavIcon(item);
          const isActive = item.title === activeItem?.title;

          return (
            <DropdownMenuItem
              key={item.title}
              asChild
              className={menuItemShellClassName}
            >
              <Link
                href={item.href}
                aria-current={isActive ? "page" : undefined}
                prefetch={navLinkPrefetch(item.href)}
                {...routePrefetchHandlers(
                  item.href,
                  schedulePrefetch,
                  cancelPrefetch,
                )}
                className={cn(
                  browseWideClassName(isActive),
                  "border-t border-white/10",
                )}
              >
                <div className="flex items-center gap-2.5">
                  <BrowseIcon icon={Icon} title={item.title} />
                  <span
                    className={cn(
                      "text-sm font-medium",
                      isActive ? "font-semibold text-primary" : "text-white",
                    )}
                  >
                    {toTitleCase(item.title)}
                  </span>
                </div>
                {isActive ? (
                  <Check
                    className="size-3.5 shrink-0 text-primary"
                    strokeWidth={1.75}
                  />
                ) : null}
              </Link>
            </DropdownMenuItem>
          );
        })}

        <DropdownMenuSeparator className="m-0 h-px bg-white/8" />

        <DropdownMenuItem asChild className={menuItemShellClassName}>
          <Link
            href="/settings"
            aria-current={isSettingsActive ? "page" : undefined}
            prefetch={true}
            {...routePrefetchHandlers(
              "/settings",
              schedulePrefetch,
              cancelPrefetch,
            )}
            className={cn(
              "group flex h-12 w-full items-center gap-2.5 px-3.5 text-sm font-medium text-white/90 outline-hidden transition-colors duration-150",
              "hover:bg-white/[0.06] hover:text-white data-[highlighted]:bg-white/[0.06] data-[highlighted]:text-white",
              isSettingsActive && "bg-primary/10 font-semibold text-primary",
            )}
          >
            <BrowseIcon icon={Settings} title="Settings" />
            <span>Settings</span>
          </Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
};

export const SiteNavDesktop = (props: SiteNavDesktopProps) => (
  <Suspense fallback={null}>
    <SiteNavDesktopInner {...props} />
  </Suspense>
);
