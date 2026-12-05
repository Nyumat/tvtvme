"use client";

import { WatchlistButton } from "@/components/watchlist/watchlist";
import { usePrepareDetailPlayback } from "@/hooks/use-prepare-detail-playback";
import { requestDetailPlay } from "@/lib/playback/detail-autoplay-href";
import type { DetailPlayIntent } from "@/lib/playback/prepare-detail-playback";
import { cn } from "@/lib/utils";
import { Info, Play } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Suspense, use } from "react";

const pillSegmentClass =
  "inline-flex h-full w-14 items-center justify-center rounded-none bg-transparent p-0 text-white transition hover:bg-white/15 focus-visible:outline-none focus-visible:ring-0 focus-visible:ring-offset-0";

const watchlistSegmentClass = cn(
  pillSegmentClass,
  "border-0 shadow-none backdrop-blur-none hover:border-transparent hover:bg-white/15 hover:shadow-none dark:hover:border-transparent dark:hover:bg-white/15",
);

type FeatureHeroWatchlistInfoPillProps = {
  contentId: number;
  mediaType: "movie" | "tv";
  detailHref: string;
  title: string;
  /** Off when the primary action is already More Info. */
  showInfo?: boolean;
};

const primaryButtonClass =
  "inline-flex h-11 min-w-[108px] cursor-pointer items-center justify-center rounded-full border border-white/80 bg-white/95 px-5 text-base font-bold text-black shadow-lg shadow-black/25 transition hover:bg-white";

export function FeatureHeroPlayButton({
  intent,
  canPlay,
  title,
}: {
  intent: DetailPlayIntent;
  canPlay: boolean;
  title: string;
}) {
  const router = useRouter();
  const { prepare, playIntentHandlers } = usePrepareDetailPlayback();

  if (!canPlay) {
    return (
      <Link
        href={intent.href}
        aria-label={`More info about ${title}`}
        className={primaryButtonClass}
      >
        <Info className="mr-1.5 size-4" />
        More Info
      </Link>
    );
  }

  return (
    <button
      type="button"
      {...playIntentHandlers(intent)}
      onClick={() => {
        prepare(intent, true);
        requestDetailPlay(router, intent.href, {
          mediaType: intent.mediaType,
          localCoords: intent.localCoords,
          eligible: true,
        });
      }}
      className={primaryButtonClass}
    >
      <Play className="mr-1.5 size-4 fill-black text-black" />
      Play
    </button>
  );
}

export function FeatureHeroWatchlistInfoPill({
  contentId,
  mediaType,
  detailHref,
  title,
  showInfo = true,
}: FeatureHeroWatchlistInfoPillProps) {
  return (
    <div className="group/pill inline-flex h-11 items-stretch overflow-hidden rounded-full border border-white/10 bg-white/10 text-white shadow-lg shadow-black/20 backdrop-blur-[20px] backdrop-saturate-150">
      <WatchlistButton
        contentId={contentId}
        mediaType={mediaType}
        variant="ghost"
        size="icon"
        className={watchlistSegmentClass}
      />
      {showInfo ? (
        <>
          <span
            className="my-2.5 w-px shrink-0 bg-white/20 transition-opacity duration-200 group-hover/pill:opacity-0"
            aria-hidden="true"
          />
          <Link
            href={detailHref}
            aria-label={`More info about ${title}`}
            className={pillSegmentClass}
          >
            <Info className="size-4" />
          </Link>
        </>
      ) : null}
    </div>
  );
}

type FeatureHeroActionsProps = {
  intent: DetailPlayIntent;
  /** From this device's ledger; may be false until hydration. */
  localCanPlay: boolean;
  showWatchlist: boolean;
  title: string;
  playEligibleIds?: Promise<number[]>;
};

function FeatureHeroActionsContent({
  intent,
  canPlay,
  showWatchlist,
  title,
}: Omit<FeatureHeroActionsProps, "localCanPlay" | "playEligibleIds"> & {
  canPlay: boolean;
}) {
  return (
    <>
      <FeatureHeroPlayButton intent={intent} canPlay={canPlay} title={title} />
      {showWatchlist ? (
        <FeatureHeroWatchlistInfoPill
          contentId={intent.contentId}
          mediaType={intent.mediaType}
          detailHref={intent.href}
          title={title}
          showInfo={canPlay}
        />
      ) : null}
    </>
  );
}

function ServerEligibleFeatureHeroActions({
  playEligibleIds,
  localCanPlay,
  ...props
}: FeatureHeroActionsProps & { playEligibleIds: Promise<number[]> }) {
  const eligibleIds = use(playEligibleIds);
  const canPlay =
    localCanPlay ||
    (props.showWatchlist && eligibleIds.includes(props.intent.contentId));
  return <FeatureHeroActionsContent {...props} canPlay={canPlay} />;
}

/** Holds the space while eligibility streams, so no wrong label paints first. */
function FeatureHeroActionsPlaceholder() {
  return (
    <>
      <span
        aria-hidden="true"
        className="inline-block h-11 w-[108px] rounded-full bg-white/10"
      />
      <span
        aria-hidden="true"
        className="inline-block h-11 w-[113px] rounded-full bg-white/10"
      />
    </>
  );
}

export function FeatureHeroActions({
  playEligibleIds,
  localCanPlay,
  ...props
}: FeatureHeroActionsProps) {
  if (!playEligibleIds) {
    return <FeatureHeroActionsContent {...props} canPlay={localCanPlay} />;
  }

  return (
    <Suspense fallback={<FeatureHeroActionsPlaceholder />}>
      <ServerEligibleFeatureHeroActions
        {...props}
        localCanPlay={localCanPlay}
        playEligibleIds={playEligibleIds}
      />
    </Suspense>
  );
}
