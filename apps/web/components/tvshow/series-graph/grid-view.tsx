"use client";

import { Button } from "@/components/ui/button";
import { ScrollArea, ScrollBar } from "@/components/ui/scroll-area";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";
import { isActiveEpisode, type ActiveTvEpisode } from "@/lib/tv-active-episode";
import { Play } from "lucide-react";
import {
  getRatingCategory,
  getRatingColor,
  getTextColorForBackground,
  type EpisodeRating,
  SeasonRatings,
} from "./types";

export type PlayEpisodeHandler = (
  seasonNumber: number,
  episodeNumber: number,
) => void;

const ratingCandidate = (episode: EpisodeRating, seasonNumber: number) => ({
  id: episode.id,
  seasonNumber,
  episodeNumber: episode.episodeNumber,
  sourceTmdbSeasonNumber: episode.sourceTmdbSeasonNumber,
  sourceTmdbEpisodeNumber: episode.sourceTmdbEpisodeNumber,
  sourceAnilistId: episode.sourceAnilistId,
  sourceEpisodeNumber: episode.sourceEpisodeNumber,
});

type GridViewProps = {
  seasons: SeasonRatings[];
  inverted: boolean;
  onPlayEpisode?: PlayEpisodeHandler;
  activeEpisode?: ActiveTvEpisode | null;
};

export function GridView({
  seasons,
  inverted,
  onPlayEpisode,
  activeEpisode,
}: GridViewProps) {
  if (seasons.length === 0) return null;

  const maxEpisodes = Math.max(...seasons.map((s) => s.episodes.length));

  if (inverted) {
    return (
      <InvertedGridView
        seasons={seasons}
        maxEpisodes={maxEpisodes}
        onPlayEpisode={onPlayEpisode}
        activeEpisode={activeEpisode}
      />
    );
  }

  return (
    <StandardGridView
      seasons={seasons}
      maxEpisodes={maxEpisodes}
      onPlayEpisode={onPlayEpisode}
      activeEpisode={activeEpisode}
    />
  );
}

function StandardGridView({
  seasons,
  maxEpisodes,
  onPlayEpisode,
  activeEpisode,
}: {
  seasons: SeasonRatings[];
  maxEpisodes: number;
  onPlayEpisode?: PlayEpisodeHandler;
  activeEpisode?: ActiveTvEpisode | null;
}) {
  return (
    <ScrollArea className="w-full">
      <div className="min-w-fit w-fit">
        <div
          className="grid gap-1"
          style={{
            gridTemplateColumns: `auto repeat(${maxEpisodes}, auto) auto`,
          }}
        >
          <div className="w-10" />
          {Array.from({ length: maxEpisodes }, (_, i) => (
            <div
              key={i}
              className="text-center text-xs sm:text-sm text-muted-foreground font-medium py-1"
            >
              E{i + 1}
            </div>
          ))}
          <div className="w-12 text-center text-xs sm:text-sm text-muted-foreground font-medium py-1">
            AVG
          </div>

          {seasons.map((season) => (
            <SeasonRow
              key={season.seasonNumber}
              season={season}
              maxEpisodes={maxEpisodes}
              onPlayEpisode={onPlayEpisode}
              activeEpisode={activeEpisode}
            />
          ))}
        </div>
      </div>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}

function SeasonRow({
  season,
  maxEpisodes,
  onPlayEpisode,
  activeEpisode,
}: {
  season: SeasonRatings;
  maxEpisodes: number;
  onPlayEpisode?: PlayEpisodeHandler;
  activeEpisode?: ActiveTvEpisode | null;
}) {
  const isActiveSeason = season.episodes.some((episode) =>
    isActiveEpisode(
      ratingCandidate(episode, season.seasonNumber),
      activeEpisode,
    ),
  );

  return (
    <>
      <div
        className={cn(
          "flex items-center justify-end pr-2 text-xs sm:text-sm font-medium transition-colors",
          isActiveSeason
            ? "text-primary font-semibold"
            : "text-muted-foreground",
        )}
        aria-current={isActiveSeason ? "true" : undefined}
      >
        S{season.seasonNumber}
      </div>
      {Array.from({ length: maxEpisodes }, (_, i) => {
        const episode = season.episodes.find((e) => e.episodeNumber === i + 1);
        if (!episode) {
          return <div key={i} className="w-9 h-6" />;
        }
        return (
          <EpisodeCell
            key={i}
            episode={episode}
            seasonNumber={season.seasonNumber}
            onPlay={onPlayEpisode}
            isActive={isActiveEpisode(
              ratingCandidate(episode, season.seasonNumber),
              activeEpisode,
            )}
          />
        );
      })}
      <SeasonAverageCell average={season.average} />
    </>
  );
}

function EpisodeCell({
  episode,
  seasonNumber,
  onPlay,
  isActive = false,
}: {
  episode: { rating: number; name: string; episodeNumber: number };
  seasonNumber: number;
  onPlay?: PlayEpisodeHandler;
  isActive?: boolean;
}) {
  const rating = episode.rating;
  const bgColor = getRatingColor(rating);
  const textColor = getTextColorForBackground(rating);
  const category = getRatingCategory(rating);

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <button
          type="button"
          className={cn(
            "relative w-9 h-6 rounded-[3px] flex items-center justify-center transition-all",
            "hover:scale-105 hover:shadow-lg focus:outline-hidden focus:ring-2 focus:ring-primary focus:ring-offset-1",
            isActive &&
              "z-10 ring-2 ring-primary ring-offset-2 ring-offset-background",
          )}
          style={{ backgroundColor: bgColor }}
          aria-label={`S${seasonNumber} E${episode.episodeNumber}: ${episode.name} - ${rating.toFixed(1)}${isActive ? " (now playing)" : ""}`}
          aria-current={isActive ? "true" : undefined}
          tabIndex={0}
        >
          <span
            className="text-base font-bold leading-none"
            style={{ color: textColor }}
          >
            {rating.toFixed(1)}
          </span>
          {isActive ? (
            <Play
              className="absolute -top-1.5 -right-1.5 size-3 fill-primary text-primary"
              aria-hidden
            />
          ) : null}
        </button>
      </TooltipTrigger>
      <TooltipContent side="top" className="max-w-xs">
        <div className="space-y-2">
          <div className="space-y-1">
            <p className="font-medium">{episode.name}</p>
            <p className="text-xs text-muted-foreground">
              S{seasonNumber} E{episode.episodeNumber}
              {isActive ? " \u00b7 Now playing" : ""}
            </p>
            <div className="flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full"
                style={{ backgroundColor: bgColor }}
              />
              <span className="text-sm font-semibold">{rating.toFixed(1)}</span>
              <span className="text-xs text-muted-foreground capitalize">
                ({category})
              </span>
            </div>
          </div>
          {onPlay ? (
            <Button
              type="button"
              size="sm"
              onClick={() => onPlay(seasonNumber, episode.episodeNumber)}
              className="h-7 w-full"
              aria-label={`Play S${seasonNumber} E${episode.episodeNumber}`}
            >
              <Play className="mr-1.5 size-3.5 fill-current" />
              Play
            </Button>
          ) : null}
        </div>
      </TooltipContent>
    </Tooltip>
  );
}

function SeasonAverageCell({ average }: { average: number }) {
  const bgColor = getRatingColor(average);

  return (
    <div className="flex items-center justify-center h-6">
      <div
        className="w-1 h-full rounded-l-[2px]"
        style={{ backgroundColor: bgColor }}
      />
      <span className="text-base font-bold text-foreground ml-1.5">
        {average.toFixed(1)}
      </span>
    </div>
  );
}

function InvertedGridView({
  seasons,
  maxEpisodes,
  onPlayEpisode,
  activeEpisode,
}: {
  seasons: SeasonRatings[];
  maxEpisodes: number;
  onPlayEpisode?: PlayEpisodeHandler;
  activeEpisode?: ActiveTvEpisode | null;
}) {
  return (
    <ScrollArea className="w-full">
      <div className="min-w-fit w-fit">
        <div
          className="grid gap-1"
          style={{
            gridTemplateColumns: `auto repeat(${seasons.length}, auto)`,
          }}
        >
          <div className="w-10" />
          {seasons.map((season) => {
            const isActiveSeason = season.episodes.some((episode) =>
              isActiveEpisode(
                ratingCandidate(episode, season.seasonNumber),
                activeEpisode,
              ),
            );
            return (
              <div
                key={season.seasonNumber}
                className={cn(
                  "text-center text-xs sm:text-sm font-medium py-1 transition-colors",
                  isActiveSeason
                    ? "text-primary font-semibold"
                    : "text-muted-foreground",
                )}
                aria-current={isActiveSeason ? "true" : undefined}
              >
                S{season.seasonNumber}
              </div>
            );
          })}

          {Array.from({ length: maxEpisodes }, (_, epIndex) => (
            <EpisodeRow
              key={epIndex}
              episodeNumber={epIndex + 1}
              seasons={seasons}
              onPlayEpisode={onPlayEpisode}
              activeEpisode={activeEpisode}
            />
          ))}

          <div className="flex items-center justify-end pr-2 text-xs sm:text-sm text-muted-foreground font-medium">
            AVG
          </div>
          {seasons.map((season) => (
            <InvertedSeasonAverageCell
              key={season.seasonNumber}
              average={season.average}
            />
          ))}
        </div>
      </div>
      <ScrollBar orientation="horizontal" />
    </ScrollArea>
  );
}

function EpisodeRow({
  episodeNumber,
  seasons,
  onPlayEpisode,
  activeEpisode,
}: {
  episodeNumber: number;
  seasons: SeasonRatings[];
  onPlayEpisode?: PlayEpisodeHandler;
  activeEpisode?: ActiveTvEpisode | null;
}) {
  return (
    <>
      <div className="flex items-center justify-end pr-2 text-xs sm:text-sm text-muted-foreground font-medium">
        E{episodeNumber}
      </div>
      {seasons.map((season) => {
        const episode = season.episodes.find(
          (e) => e.episodeNumber === episodeNumber,
        );
        if (!episode) {
          return <div key={season.seasonNumber} className="w-9 h-6" />;
        }
        return (
          <EpisodeCell
            key={season.seasonNumber}
            episode={episode}
            seasonNumber={season.seasonNumber}
            onPlay={onPlayEpisode}
            isActive={isActiveEpisode(
              ratingCandidate(episode, season.seasonNumber),
              activeEpisode,
            )}
          />
        );
      })}
    </>
  );
}

function InvertedSeasonAverageCell({ average }: { average: number }) {
  const bgColor = getRatingColor(average);

  return (
    <div className="flex flex-col items-center justify-center w-9 h-8 gap-0.5">
      <span className="text-base font-bold text-foreground leading-none">
        {average.toFixed(1)}
      </span>
      <div
        className="w-full h-1 rounded-[2px]"
        style={{ backgroundColor: bgColor }}
      />
    </div>
  );
}
