"use client";

import { useSearchCardStyle } from "./use-search-card-style";
import { cn } from "@/lib/utils";
import styles from "./search-gallery.module.css";

export function SearchResultsSkeleton({
  count = 12,
  className,
}: {
  count?: number;
  variant?: "row" | "card";
  className?: string;
}) {
  const cardStyle = useSearchCardStyle();
  return (
    <div
      data-card-style={cardStyle}
      role="status"
      aria-label="Searching titles"
      className={cn(styles.gallery, className)}
    >
      <span className="sr-only">Searching titles...</span>
      {Array.from({ length: count }, (_, index) => (
        <div key={index} aria-hidden="true" className={styles.tile}>
          <div className={styles.skeletonPoster} />
          <div className={styles.skeletonTitle} />
          <div className={styles.skeletonMeta} />
        </div>
      ))}
    </div>
  );
}
