"use client";

import { cn } from "@/lib/utils";
import { type KeyboardEvent, type ReactNode, useEffect, useRef } from "react";
import "./search-page-flare.css";

const FLARE_SIZE = 400;
const FLARE_GRADIENT =
  "radial-gradient(circle at center, rgba(92, 14, 88, 0.95), rgba(92, 14, 88, 0) 55%)";

type SearchPageFlareBaseProps = {
  className?: string;
  children?: ReactNode;
  tabIndex?: number;
  onKeyUp?: (event: KeyboardEvent<HTMLDivElement>) => void;
};

export function SearchPageFlareBase({
  className,
  children,
  tabIndex,
  onKeyUp,
}: SearchPageFlareBaseProps) {
  return (
    <div
      tabIndex={tabIndex}
      className={cn("relative", className)}
      onKeyUp={onKeyUp}
    >
      {children}
    </div>
  );
}

export function SearchPageFlareChild({
  className,
  children,
}: {
  className?: string;
  children?: ReactNode;
}) {
  return (
    <div className={cn("relative min-h-11 flex-1 md:min-h-14", className)}>
      {children}
    </div>
  );
}

type SearchPageFlareLightProps = {
  className?: string;
  backgroundClass: string;
  enabled?: boolean;
  flareSize?: number;
};

export function SearchPageFlareLight({
  className,
  backgroundClass,
  enabled = false,
  flareSize = FLARE_SIZE,
}: SearchPageFlareLightProps) {
  const outerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleMouseMove = (event: MouseEvent) => {
      if (!outerRef.current) return;
      const rect = outerRef.current.getBoundingClientRect();
      const halfSize = flareSize / 2;
      outerRef.current.style.setProperty(
        "--search-page-flare-x",
        `${(event.clientX - rect.left - halfSize).toFixed(0)}px`,
      );
      outerRef.current.style.setProperty(
        "--search-page-flare-y",
        `${(event.clientY - rect.top - halfSize).toFixed(0)}px`,
      );
    };

    document.addEventListener("mousemove", handleMouseMove);
    return () => document.removeEventListener("mousemove", handleMouseMove);
  }, [flareSize]);

  return (
    <div
      ref={outerRef}
      className={cn(
        "search-page-flare-light pointer-events-none absolute inset-0 overflow-hidden",
        enabled && "!opacity-100",
        className,
      )}
      style={{
        backgroundImage: FLARE_GRADIENT,
        backgroundPosition:
          "var(--search-page-flare-x, 50%) var(--search-page-flare-y, 50%)",
        backgroundRepeat: "no-repeat",
        backgroundSize: `${flareSize}px ${flareSize}px`,
      }}
    >
      <div
        className={cn(
          "absolute inset-px overflow-hidden",
          className,
          backgroundClass,
        )}
      >
        <div
          className="absolute inset-0 opacity-[0.08]"
          style={{
            backgroundImage: FLARE_GRADIENT,
            backgroundPosition:
              "var(--search-page-flare-x, 50%) var(--search-page-flare-y, 50%)",
            backgroundRepeat: "no-repeat",
            backgroundSize: `${flareSize}px ${flareSize}px`,
          }}
        />
      </div>
    </div>
  );
}
