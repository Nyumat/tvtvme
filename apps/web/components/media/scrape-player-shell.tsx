"use client";

import Image from "next/image";
import type { ReactNode } from "react";

import { HERO_MEDIA_OPACITY_TRANSITION_CLASS } from "@/components/hero/hero-overlay";
import { cn } from "@/lib/utils";

type ScrapePlayerShellProps = {
  backdropUrl?: string | null;
  blurBackdrop?: boolean;
  hideBackdrop?: boolean;
  className?: string;
  children: ReactNode;
};

export function ScrapePlayerShell({
  backdropUrl,
  blurBackdrop = false,
  hideBackdrop = false,
  className,
  children,
}: ScrapePlayerShellProps) {
  return (
    <div className={cn("relative h-full w-full overflow-visible", className)}>
      <div
        className="absolute inset-0 overflow-hidden rounded-[1.35rem]"
        aria-hidden
      >
        {backdropUrl ? (
          <Image
            src={backdropUrl}
            alt=""
            fill
            priority
            sizes="(max-width: 1280px) 100vw, 1280px"
            className={cn(
              "object-cover",
              HERO_MEDIA_OPACITY_TRANSITION_CLASS,
              hideBackdrop && "opacity-0",
              !hideBackdrop &&
                blurBackdrop &&
                "scale-[1.02] blur-sm brightness-50",
            )}
          />
        ) : null}

        <div
          className={cn(
            "pointer-events-none absolute inset-0 bg-black/50",
            HERO_MEDIA_OPACITY_TRANSITION_CLASS,
            hideBackdrop && "opacity-0",
            !hideBackdrop && blurBackdrop && "bg-black/60",
          )}
        />
      </div>

      <div className="relative z-10 h-full w-full">{children}</div>
    </div>
  );
}
