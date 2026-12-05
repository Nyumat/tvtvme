"use client";

import { Geist, Geist_Mono } from "next/font/google";
import Image from "next/image";

import { ScrapeLoadingTips } from "@/components/media/controls/scrape-loading-tips";
import { SymmetricWave } from "@/components/media/controls/symmetric-wave";
import { cn } from "@/lib/utils";

const geistSans = Geist({
  subsets: ["latin"],
  display: "swap",
});

const geistMono = Geist_Mono({
  subsets: ["latin"],
  display: "swap",
});

type PlaybackLoadingPhase = "discovering" | "starting" | "still-there";

type PlaybackLoadingOverlayProps = {
  phase: PlaybackLoadingPhase;
  message: string;
  showTips?: boolean;
  onResume?: () => void;
  action?: { label: string; onClick: () => void } | null;
  className?: string;
};

const BRAND_MARK_SRC = "/nyumat-n.png";
const BRAND_MARK_ALT = "tvtvme";
const BRAND_MARK_SIZE = 40;
/** Most common face pixel of the N mark rendered above the wave (`public/nyumat-n.png`). */
const LOGO_PINK = "#ca4bc1";

/**
 * The player is offset from the viewport centre by the reserved control chrome
 * (`top: 3.75rem`, `height: calc(100% - 13.75rem)`). Nudge the stack back so it
 * reads as centred on screen rather than inside the video box.
 */
const VIEWPORT_CENTER_NUDGE = "translate-y-[3.125rem]";

const overlayButtonClass =
  "h-8 rounded-md border border-[#ca4bc1]/25 bg-black px-3 text-sm font-medium text-white transition-colors hover:border-[#ca4bc1]/45 hover:bg-[#ca4bc1]/20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#ca4bc1]/60";

export function PlaybackLoadingOverlay({
  phase,
  message,
  showTips = false,
  onResume,
  action = null,
  className,
}: PlaybackLoadingOverlayProps) {
  const showProgress = phase !== "still-there";

  return (
    <div
      className={cn(
        geistSans.className,
        "absolute inset-0 z-40 flex items-center justify-center overflow-hidden rounded-[1.35rem] bg-black px-6 text-white",
        className,
      )}
      role="status"
      aria-live="polite"
      aria-busy={showProgress}
    >
      <div
        className={cn(
          "relative flex w-full max-w-sm flex-col items-center gap-8 text-center",
          VIEWPORT_CENTER_NUDGE,
        )}
      >
        <Image
          src={BRAND_MARK_SRC}
          alt={BRAND_MARK_ALT}
          width={BRAND_MARK_SIZE}
          height={BRAND_MARK_SIZE}
          unoptimized
          loading="eager"
          fetchPriority="high"
          className="h-10 w-auto select-none"
          style={{ height: BRAND_MARK_SIZE }}
        />

        <div className="flex w-full flex-col items-center gap-5">
          {phase === "still-there" && message ? (
            <p className="flex h-10 w-full items-center justify-center text-sm tracking-[-0.01em] text-[#888]">
              {message}
            </p>
          ) : null}
          <div className="relative flex items-center justify-center">
            <div
              aria-hidden
              className="pointer-events-none absolute inset-x-4 -inset-y-2 -z-10 rounded-full blur-xl"
              style={{
                background: `radial-gradient(closest-side, ${LOGO_PINK}28, transparent 72%)`,
              }}
            />
            <SymmetricWave
              active={showProgress}
              className={cn(geistMono.className, "text-[#ca4bc1]")}
            />
          </div>
          {showTips ? (
            <div className="flex h-16 w-full max-w-xs items-center justify-center">
              <ScrapeLoadingTips />
            </div>
          ) : null}
          <div className="flex h-8 items-center justify-center">
            {action ? (
              <button
                type="button"
                onClick={action.onClick}
                className={overlayButtonClass}
              >
                {action.label}
              </button>
            ) : null}
            {!action && onResume ? (
              <button
                type="button"
                onClick={onResume}
                className={overlayButtonClass}
              >
                Resume
              </button>
            ) : null}
          </div>
        </div>
      </div>
    </div>
  );
}
