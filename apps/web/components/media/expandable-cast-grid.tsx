"use client";

import { Button } from "@/components/ui/button";
import { useActiveMediaTransitionStore } from "@/hooks/use-media-view-transition-name";
import { sortWithProfilePathFirst } from "@/lib/media-poster-path";
import { cn } from "@/lib/utils";
import type { Cast } from "@/tmdb/models";
import { ChevronDown, ChevronUp } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import {
  MediaCastCard,
  mediaCastGridClass,
} from "@/components/media/media-shared";

const COLLAPSED_ROWS = 3;

const RETURNING_PERSON_NAME = /^person-(\d+)$/;

/**
 * The person the user is navigating back from, if any. Used to make sure the
 * cast member that owns the returning morph name is actually rendered, even
 * when it would normally sit behind the collapsed "read more" state.
 */
function useReturningPersonId() {
  return useActiveMediaTransitionStore((state) => {
    const name = state.returningSharedName;
    if (!name) return null;
    return name.match(RETURNING_PERSON_NAME)?.[1] ?? null;
  });
}

const getColumnCount = () => {
  if (typeof window === "undefined") return 5;

  const width = window.innerWidth;
  if (width >= 1024) return 5;
  if (width >= 768) return 4;
  if (width >= 640) return 3;
  return 2;
};

type ExpandableCastGridProps = {
  cast: Cast[];
};

export function ExpandableCastGrid({ cast }: ExpandableCastGridProps) {
  const returningPersonId = useReturningPersonId();
  const [columnCount, setColumnCount] = useState(getColumnCount);
  const sortedCast = useMemo(() => sortWithProfilePathFirst(cast), [cast]);
  const collapsedCount = columnCount * COLLAPSED_ROWS;
  const canExpand = sortedCast.length > collapsedCount;
  const [isExpanded, setIsExpanded] = useState(() => {
    if (!returningPersonId) return false;
    const returningIndex = sortedCast.findIndex(
      (member) => String(member.id) === returningPersonId,
    );
    return returningIndex >= collapsedCount;
  });
  const visibleCast =
    isExpanded || !canExpand ? sortedCast : sortedCast.slice(0, collapsedCount);

  useEffect(() => {
    const handleResize = () => setColumnCount(getColumnCount());

    handleResize();
    window.addEventListener("resize", handleResize);
    return () => window.removeEventListener("resize", handleResize);
  }, []);

  return (
    <div className="relative">
      <div
        className={cn(mediaCastGridClass, canExpand && !isExpanded && "pb-8")}
      >
        {visibleCast.map((castMember) => (
          <MediaCastCard
            key={castMember.credit_id || castMember.id}
            {...castMember}
          />
        ))}
      </div>

      {canExpand ? (
        <div
          className={cn(
            "flex justify-center",
            !isExpanded &&
              "pointer-events-none absolute inset-x-0 bottom-0 items-end bg-linear-to-t from-background via-background/95 to-transparent pt-20",
            isExpanded && "mt-8",
          )}
        >
          <Button
            type="button"
            variant="secondary"
            className="pointer-events-auto h-10 rounded-full border border-white/15 bg-background/90 px-4 text-sm font-semibold shadow-xl shadow-black/20 backdrop-blur-md hover:bg-background"
            onClick={() => setIsExpanded((current) => !current)}
          >
            {isExpanded ? (
              <>
                Show less <ChevronUp className="size-4" aria-hidden />
              </>
            ) : (
              <>
                Read more cast <ChevronDown className="size-4" aria-hidden />
              </>
            )}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
