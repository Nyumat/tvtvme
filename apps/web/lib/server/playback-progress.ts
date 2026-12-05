import "server-only";

import { catalogFieldsForWrite } from "@/lib/content/content-catalog";
import { db, playbackProgress, watchlist } from "@/db";
import { and, desc, eq } from "drizzle-orm";
import type {
  ListedPlaybackProgress,
  PlaybackMediaType,
  PlaybackProgressEntry,
  PlaybackProgressKey,
} from "@/lib/playback/progress-storage";
import {
  mergePlaybackProgressEntry,
  progressStorageKey,
} from "@/lib/playback/progress-storage";

type PlaybackDb = Pick<typeof db, "select" | "insert" | "update">;

export type ServerPlaybackProgressRow = {
  mediaType: PlaybackMediaType;
  contentId: number;
  contentCatalog?: "tmdb" | "anime" | null;
  anilistId?: number | null;
  tmdbId?: number | null;
  seasonNumber: number;
  episodeNumber: number;
  watchedSeconds: number;
  durationSeconds: number;
  updatedAt: Date;
};

const toListedEntry = (
  row: ServerPlaybackProgressRow,
): ListedPlaybackProgress => {
  const seasonNumber = row.seasonNumber > 0 ? row.seasonNumber : undefined;
  const episodeNumber = row.episodeNumber > 0 ? row.episodeNumber : undefined;
  const storageKey = progressStorageKey({
    mediaType: row.mediaType,
    contentId: row.contentId,
    seasonNumber,
    episodeNumber,
    contentCatalog: row.contentCatalog ?? null,
    anilistId: row.anilistId ?? null,
    tmdbId: row.tmdbId ?? null,
  });

  return {
    mediaType: row.mediaType,
    contentId: row.contentId,
    contentCatalog: row.contentCatalog ?? null,
    anilistId: row.anilistId ?? null,
    tmdbId: row.tmdbId ?? null,
    seasonNumber,
    episodeNumber,
    watched: row.watchedSeconds,
    duration: row.durationSeconds,
    updatedAt: row.updatedAt.getTime(),
    storageKey,
  };
};

const rowFromDb = (
  row: typeof playbackProgress.$inferSelect,
): ServerPlaybackProgressRow => ({
  mediaType: row.mediaType,
  contentId: row.contentId,
  contentCatalog: row.contentCatalog,
  anilistId: row.anilistId,
  tmdbId: row.tmdbId,
  seasonNumber: row.seasonNumber,
  episodeNumber: row.episodeNumber,
  watchedSeconds: row.watchedSeconds,
  durationSeconds: row.durationSeconds,
  updatedAt: row.updatedAt,
});

export const listUserPlaybackProgress = async (
  userId: string,
): Promise<ListedPlaybackProgress[]> => {
  const rows = await db
    .select()
    .from(playbackProgress)
    .where(eq(playbackProgress.userId, userId))
    .orderBy(desc(playbackProgress.updatedAt));

  return rows.map((row) => toListedEntry(rowFromDb(row)));
};

export const getUserPlaybackProgress = async (
  userId: string,
  key: PlaybackProgressKey,
): Promise<PlaybackProgressEntry | null> => {
  const seasonNumber = key.seasonNumber ?? 0;
  const episodeNumber = key.episodeNumber ?? 0;

  const rows = await db
    .select()
    .from(playbackProgress)
    .where(
      and(
        eq(playbackProgress.userId, userId),
        eq(playbackProgress.mediaType, key.mediaType),
        eq(playbackProgress.contentId, key.contentId),
        eq(playbackProgress.seasonNumber, seasonNumber),
        eq(playbackProgress.episodeNumber, episodeNumber),
      ),
    )
    .limit(1);

  const row = rows[0];
  if (!row) {
    return null;
  }

  return {
    watched: row.watchedSeconds,
    duration: row.durationSeconds,
    updatedAt: row.updatedAt.getTime(),
  };
};

export const upsertUserPlaybackProgress = async (
  userId: string,
  key: PlaybackProgressKey,
  entry: Omit<PlaybackProgressEntry, "updatedAt">,
  options?: { updatedAt?: number; pinUpdatedAt?: boolean },
): Promise<void> => {
  const updatedAt =
    options?.updatedAt != null ? new Date(options.updatedAt) : new Date();
  await upsertUserPlaybackProgressRow(db, userId, key, entry, updatedAt, {
    pinUpdatedAt: options?.pinUpdatedAt === true,
  });
};

export type PlaybackProgressWrite = {
  mediaType: PlaybackMediaType;
  contentId: number;
  contentCatalog?: "tmdb" | "anime" | null;
  anilistId?: number | null;
  tmdbId?: number | null;
  seasonNumber?: number;
  episodeNumber?: number;
  watched: number;
  duration: number;
  updatedAt: number;
};

export const bulkUpsertUserPlaybackProgress = async (
  userId: string,
  entries: PlaybackProgressWrite[],
): Promise<void> => {
  if (entries.length === 0) {
    return;
  }

  await db.transaction(async (tx) => {
    for (const listed of entries) {
      await upsertUserPlaybackProgressRow(
        tx,
        userId,
        {
          mediaType: listed.mediaType,
          contentId: listed.contentId,
          seasonNumber: listed.seasonNumber,
          episodeNumber: listed.episodeNumber,
          contentCatalog: listed.contentCatalog ?? null,
          anilistId: listed.anilistId ?? null,
          tmdbId: listed.tmdbId ?? null,
        },
        {
          watched: listed.watched,
          duration: listed.duration,
        },
        new Date(listed.updatedAt),
      );
    }
  });
};

const upsertUserPlaybackProgressRow = async (
  executor: PlaybackDb,
  userId: string,
  key: PlaybackProgressKey,
  entry: Omit<PlaybackProgressEntry, "updatedAt">,
  updatedAt: Date,
  options?: { pinUpdatedAt?: boolean },
): Promise<void> => {
  const seasonNumber = key.seasonNumber ?? 0;
  const episodeNumber = key.episodeNumber ?? 0;
  const catalogFields = catalogFieldsForWrite({
    mediaType: key.mediaType,
    contentId: key.contentId,
    contentCatalog: key.contentCatalog,
    anilistId: key.anilistId,
    tmdbId: key.tmdbId,
  });

  const existingRows = await executor
    .select({
      id: playbackProgress.id,
      watchedSeconds: playbackProgress.watchedSeconds,
      durationSeconds: playbackProgress.durationSeconds,
      updatedAt: playbackProgress.updatedAt,
      contentCatalog: playbackProgress.contentCatalog,
      anilistId: playbackProgress.anilistId,
      tmdbId: playbackProgress.tmdbId,
    })
    .from(playbackProgress)
    .where(
      and(
        eq(playbackProgress.userId, userId),
        eq(playbackProgress.mediaType, key.mediaType),
        eq(playbackProgress.contentId, key.contentId),
        eq(playbackProgress.seasonNumber, seasonNumber),
        eq(playbackProgress.episodeNumber, episodeNumber),
      ),
    )
    .limit(1);

  const existing = existingRows[0];
  if (!existing) {
    await executor.insert(playbackProgress).values({
      userId,
      contentId: key.contentId,
      mediaType: key.mediaType,
      contentCatalog: catalogFields.contentCatalog,
      anilistId: catalogFields.anilistId,
      tmdbId: catalogFields.tmdbId,
      seasonNumber,
      episodeNumber,
      watchedSeconds: entry.watched,
      durationSeconds: entry.duration,
      updatedAt,
    });
    return;
  }

  const existingEntry: PlaybackProgressEntry = {
    watched: existing.watchedSeconds,
    duration: existing.durationSeconds,
    updatedAt: existing.updatedAt.getTime(),
  };

  const merged = mergePlaybackProgressEntry(
    existingEntry,
    entry,
    updatedAt.getTime(),
  );

  const identityPatch =
    existing.contentCatalog === "tmdb" &&
    catalogFields.contentCatalog === "anime"
      ? {
          contentCatalog: catalogFields.contentCatalog,
          anilistId: catalogFields.anilistId,
          tmdbId: catalogFields.tmdbId ?? existing.tmdbId,
        }
      : {};

  if (
    merged.watched === existingEntry.watched &&
    merged.duration === existingEntry.duration &&
    merged.updatedAt === existingEntry.updatedAt &&
    Object.keys(identityPatch).length === 0
  ) {
    return;
  }

  await executor
    .update(playbackProgress)
    .set({
      watchedSeconds: merged.watched,
      durationSeconds: merged.duration,
      updatedAt: options?.pinUpdatedAt ? updatedAt : new Date(merged.updatedAt),
      ...identityPatch,
    })
    .where(eq(playbackProgress.id, existing.id));
};

export const dismissWatchlistTitle = async (
  userId: string,
  mediaType: PlaybackMediaType,
  contentId: number,
  dismissedAt: Date = new Date(),
  identity?: {
    contentCatalog?: "tmdb" | "anime" | null;
    anilistId?: number | null;
    tmdbId?: number | null;
  },
): Promise<void> => {
  const existing = await db
    .select({ id: watchlist.id })
    .from(watchlist)
    .where(
      and(
        eq(watchlist.userId, userId),
        eq(watchlist.contentId, contentId),
        eq(watchlist.mediaType, mediaType),
      ),
    )
    .limit(1);

  if (existing.length > 0) {
    await db
      .update(watchlist)
      .set({ dismissedAt, updatedAt: dismissedAt })
      .where(eq(watchlist.id, existing[0].id));
    return;
  }

  const catalogFields = catalogFieldsForWrite({
    mediaType,
    contentId,
    contentCatalog: identity?.contentCatalog,
    anilistId: identity?.anilistId,
    tmdbId: identity?.tmdbId,
  });

  await db.insert(watchlist).values({
    userId,
    contentId,
    mediaType,
    contentCatalog: catalogFields.contentCatalog,
    anilistId: catalogFields.anilistId,
    tmdbId: catalogFields.tmdbId,
    status: "watching",
    dismissedAt,
    lastWatchedAt: dismissedAt,
  });
};
