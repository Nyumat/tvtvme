import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

type DetailSectionShellProps = {
  title: string;
  id?: string;
  headingClassName?: string;
  children: ReactNode;
};

/**
 * Mirrors the detail page section heading used by the movie/tv tab panels so
 * the loading state and the hydrated content share `scroll-mt`, heading scale,
 * and the primary accent bar.
 */
export function DetailSectionShell({
  title,
  id,
  headingClassName,
  children,
}: DetailSectionShellProps) {
  return (
    <section id={id} className="scroll-mt-24" aria-hidden>
      <h2
        className={cn(
          "mb-5 flex items-center gap-3 text-2xl font-semibold text-foreground sm:text-3xl",
          headingClassName,
        )}
      >
        <span className="h-8 w-1 rounded-full bg-primary" aria-hidden />
        {title}
      </h2>
      {children}
    </section>
  );
}

// These compatibility exports keep section boundaries in place without
// placeholder grids, fake headings, shimmer, or empty reserved card space.
export function OverviewSectionSkeleton() {
  return null;
}
export function CastGridSkeleton(_props: { count?: number } = {}) {
  return null;
}
export function CastSectionSkeleton() {
  return null;
}
export function RecommendationsGridSkeleton(_props: { count?: number } = {}) {
  return null;
}
export function RecommendationsSectionSkeleton(
  _props: { count?: number } = {},
) {
  return null;
}
export function EpisodesSectionSkeleton() {
  return null;
}
export function SeriesGraphSkeleton() {
  return null;
}
export function SeriesGraphSectionSkeleton() {
  return null;
}
