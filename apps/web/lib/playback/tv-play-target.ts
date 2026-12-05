import { z } from "zod";

import type { Episode } from "@/lib/domain/typings";
import {
  getPlaybackProgress,
  PLAYBACK_FINISH_BUFFER_SECONDS,
  resolveResumeTime,
} from "@/lib/playback/progress-storage";
import { withPageTvApiPath } from "@/lib/tv-detail-catalog";
import type { LocalTvWatchCoords } from "@/lib/tv-watch-target";

/**
 * What a show-level Play means for saved coordinates. `lastWatched*` rows are
 * written on every progress save, so only a finished ledger entry advances.
 */
export type TvContinuation =
  | { kind: "play"; coords: LocalTvWatchCoords; resume: boolean }
  | { kind: "advance"; after: LocalTvWatchCoords | null };

export const resolveTvContinuation = (
  contentId: number,
  coords: LocalTvWatchCoords | null,
): TvContinuation => {
  if (!coords) {
    return { kind: "advance", after: null };
  }

  const entry = getPlaybackProgress({ mediaType: "tv", contentId, ...coords });
  if (resolveResumeTime(entry) > 0) {
    return { kind: "play", coords, resume: true };
  }

  const finished =
    entry != null &&
    entry.duration > 0 &&
    entry.watched > 0 &&
    entry.duration - Math.min(entry.watched, entry.duration) <=
      PLAYBACK_FINISH_BUFFER_SECONDS;

  return finished
    ? { kind: "advance", after: coords }
    : { kind: "play", coords, resume: false };
};

export type TvPlayTarget =
  | {
      kind: "ready";
      seasonNumber: number;
      episode: Episode;
      seasonEpisodes: Episode[];
      resume: boolean;
    }
  | { kind: "caught-up" }
  | { kind: "missing-episode"; coords: LocalTvWatchCoords };

export type TvPlayTargetLoaders = {
  loadSeason: (seasonNumber: number) => Promise<Episode[]>;
  loadNextEpisode: (
    after: LocalTvWatchCoords | null,
    signal?: AbortSignal,
  ) => Promise<LocalTvWatchCoords | null>;
};

/** Never substitutes another episode: a missing target is reported, not guessed. */
export const resolveTvPlayTarget = async (
  continuation: TvContinuation,
  loaders: TvPlayTargetLoaders,
  signal?: AbortSignal,
): Promise<TvPlayTarget> => {
  let coords: LocalTvWatchCoords;
  let resume = false;
  switch (continuation.kind) {
    case "play":
      coords = continuation.coords;
      resume = continuation.resume;
      break;
    case "advance": {
      const next = await loaders.loadNextEpisode(continuation.after, signal);
      if (!next) {
        return { kind: "caught-up" };
      }
      coords = next;
      break;
    }
    default: {
      const unreachable: never = continuation;
      return unreachable;
    }
  }

  signal?.throwIfAborted();
  const seasonEpisodes = await loaders.loadSeason(coords.seasonNumber);
  signal?.throwIfAborted();
  const episode = seasonEpisodes.find(
    (entry) => entry.episode_number === coords.episodeNumber,
  );
  if (!episode) {
    return { kind: "missing-episode", coords };
  }

  return {
    kind: "ready",
    seasonNumber: coords.seasonNumber,
    episode,
    seasonEpisodes,
    resume,
  };
};

const nextEpisodeResponseSchema = z.object({
  episodeInfo: z
    .object({
      nextUnwatchedEpisode: z
        .object({
          seasonNumber: z.number().int().nonnegative(),
          episodeNumber: z.number().int().positive(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
});

export const fetchTvNextEpisode = async (
  contentId: number,
  pagePathname: string,
  after: LocalTvWatchCoords | null,
  signal?: AbortSignal,
): Promise<LocalTvWatchCoords | null> => {
  const query = new URLSearchParams();
  if (after) {
    query.set("lastWatchedSeason", String(after.seasonNumber));
    query.set("lastWatchedEpisode", String(after.episodeNumber));
  }
  const search = query.toString();
  const response = await fetch(
    withPageTvApiPath(
      `/api/tv/${contentId}/next-episode${search ? `?${search}` : ""}`,
      pagePathname,
    ),
    { signal },
  );
  if (!response.ok) {
    throw new Error("Could not find the next episode");
  }

  const parsed = nextEpisodeResponseSchema.parse(await response.json());
  return parsed.episodeInfo?.nextUnwatchedEpisode ?? null;
};
