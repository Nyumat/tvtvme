import { config } from "dotenv";
import { access, readFile } from "node:fs/promises";
import path from "node:path";
import { resolve } from "node:path";
import { drizzle } from "drizzle-orm/postgres-js";
import { eq } from "drizzle-orm";
import postgres from "postgres";

import { catalogFieldsForWrite } from "../lib/content/content-catalog";
import {
  parseFribbAnimeList,
  resolveFribbTmdbMapping,
  type FribbMappingItem,
} from "../lib/fribb-core";
import * as schema from "../db/schema";

config({ path: resolve(process.cwd(), "apps/web/.env.local") });
config({ path: resolve(process.cwd(), ".env.local") });

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) {
  throw new Error("DATABASE_URL is required");
}

const dryRun = process.argv.includes("--dry-run");
const limitArg = process.argv.find((arg) => arg.startsWith("--limit="));
const limit = limitArg
  ? Number.parseInt(limitArg.split("=")[1] ?? "", 10)
  : null;

const sql = postgres(databaseUrl, { max: 1, connect_timeout: 10 });
const db = drizzle(sql, { schema });

type Row = {
  id: string;
  mediaType: "movie" | "tv";
  contentId: number;
  contentCatalog: "tmdb" | "anime";
  anilistId: number | null;
  tmdbId: number | null;
};

let fribbMapping: Record<number, { tv?: number }> | null = null;

const readBundledFribbList = async (): Promise<FribbMappingItem[] | null> => {
  const filePath = path.join(
    process.cwd(),
    "data/anime-mappings/anime-list-mini.json",
  );
  try {
    await access(filePath);
    const raw = await readFile(filePath, "utf8");
    return JSON.parse(raw) as FribbMappingItem[];
  } catch {
    return null;
  }
};

const loadFribbMapping = async () => {
  if (!fribbMapping) {
    const raw = await readBundledFribbList();
    fribbMapping = raw ? parseFribbAnimeList(raw) : {};
  }
  return fribbMapping;
};

const getTmdbIdFromFribb = async (anilistId: number) => {
  const mapping = await loadFribbMapping();
  const entry = mapping[anilistId];
  if (!entry) {
    return null;
  }
  const mapped = resolveFribbTmdbMapping(entry);
  return mapped?.type === "tv" && mapped.id > 0 ? mapped : null;
};

const probeTmdbTvExists = async (contentId: number): Promise<boolean> => {
  const apiKey = process.env.TMDB_API_KEY;
  if (!apiKey) return false;
  try {
    const response = await fetch(
      `https://api.themoviedb.org/3/tv/${contentId}?api_key=${apiKey}`,
    );
    return response.ok;
  } catch {
    return false;
  }
};

const probeAnilistExists = async (contentId: number): Promise<boolean> => {
  try {
    const response = await fetch("https://graphql.anilist.co", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: `query ($id: Int) { Media(id: $id, type: ANIME) { id } }`,
        variables: { id: contentId },
      }),
    });
    if (!response.ok) {
      return false;
    }
    const data = (await response.json()) as {
      data?: { Media?: { id?: number } };
    };
    return typeof data.data?.Media?.id === "number";
  } catch {
    return false;
  }
};

const resolveCatalogForRow = async (row: Row) => {
  if (row.mediaType === "movie") {
    return catalogFieldsForWrite({
      mediaType: "movie",
      contentId: row.contentId,
    });
  }

  if (row.contentCatalog === "anime" || row.anilistId) {
    const anilistId = row.anilistId ?? row.contentId;
    const mapped = await getTmdbIdFromFribb(anilistId);
    const mappedTmdbId =
      mapped?.type === "tv" && mapped.id > 0 ? mapped.id : row.tmdbId;
    return catalogFieldsForWrite({
      mediaType: "tv",
      contentId: row.contentId,
      contentCatalog: "anime",
      anilistId,
      tmdbId: mappedTmdbId,
    });
  }

  if (await probeTmdbTvExists(row.contentId)) {
    return catalogFieldsForWrite({
      mediaType: "tv",
      contentId: row.contentId,
      contentCatalog: "tmdb",
      tmdbId: row.contentId,
    });
  }

  const mapping = await loadFribbMapping();
  if (mapping[row.contentId]) {
    const anilistId = row.contentId;
    const mapped = await getTmdbIdFromFribb(anilistId);
    const mappedTmdbId =
      mapped?.type === "tv" && mapped.id > 0 ? mapped.id : null;
    return catalogFieldsForWrite({
      mediaType: "tv",
      contentId: row.contentId,
      contentCatalog: "anime",
      anilistId,
      tmdbId: mappedTmdbId,
    });
  }

  if (await probeAnilistExists(row.contentId)) {
    const anilistId = row.contentId;
    const mapped = await getTmdbIdFromFribb(anilistId);
    const mappedTmdbId =
      mapped?.type === "tv" && mapped.id > 0 ? mapped.id : null;
    return catalogFieldsForWrite({
      mediaType: "tv",
      contentId: row.contentId,
      contentCatalog: "anime",
      anilistId,
      tmdbId: mappedTmdbId,
    });
  }

  if (row.contentCatalog === "tmdb" && row.anilistId == null) {
    return catalogFieldsForWrite({
      mediaType: "tv",
      contentId: row.contentId,
      contentCatalog: "tmdb",
      tmdbId: row.tmdbId ?? row.contentId,
    });
  }

  return catalogFieldsForWrite({
    mediaType: "tv",
    contentId: row.contentId,
    contentCatalog: "tmdb",
    tmdbId: row.tmdbId ?? row.contentId,
  });
};

const backfillTable = async (
  tableName: "watchlist" | "playback_progress",
  rows: Row[],
) => {
  let updated = 0;

  for (const row of rows) {
    const next = await resolveCatalogForRow(row);
    const changed =
      row.contentCatalog !== next.contentCatalog ||
      row.anilistId !== next.anilistId ||
      row.tmdbId !== next.tmdbId;

    if (!changed) {
      continue;
    }

    updated += 1;
    console.log(
      `[${tableName}] ${row.id} ${row.mediaType}/${row.contentId} -> catalog=${next.contentCatalog} anilist=${next.anilistId} tmdb=${next.tmdbId}`,
    );

    if (dryRun) {
      continue;
    }

    if (tableName === "watchlist") {
      await db
        .update(schema.watchlist)
        .set({
          contentCatalog: next.contentCatalog,
          anilistId: next.anilistId,
          tmdbId: next.tmdbId,
        })
        .where(eq(schema.watchlist.id, row.id));
      continue;
    }

    await db
      .update(schema.playbackProgress)
      .set({
        contentCatalog: next.contentCatalog,
        anilistId: next.anilistId,
        tmdbId: next.tmdbId,
      })
      .where(eq(schema.playbackProgress.id, row.id));
  }

  return updated;
};

const main = async () => {
  const watchlistRows = await db
    .select({
      id: schema.watchlist.id,
      mediaType: schema.watchlist.mediaType,
      contentId: schema.watchlist.contentId,
      contentCatalog: schema.watchlist.contentCatalog,
      anilistId: schema.watchlist.anilistId,
      tmdbId: schema.watchlist.tmdbId,
    })
    .from(schema.watchlist);

  const playbackRows = await db
    .select({
      id: schema.playbackProgress.id,
      mediaType: schema.playbackProgress.mediaType,
      contentId: schema.playbackProgress.contentId,
      contentCatalog: schema.playbackProgress.contentCatalog,
      anilistId: schema.playbackProgress.anilistId,
      tmdbId: schema.playbackProgress.tmdbId,
    })
    .from(schema.playbackProgress);

  const scopedWatchlist =
    limit != null && Number.isFinite(limit)
      ? watchlistRows.slice(0, limit)
      : watchlistRows;
  const scopedPlayback =
    limit != null && Number.isFinite(limit)
      ? playbackRows.slice(0, limit)
      : playbackRows;

  const watchlistUpdated = await backfillTable("watchlist", scopedWatchlist);
  const playbackUpdated = await backfillTable(
    "playback_progress",
    scopedPlayback,
  );

  console.log(
    `Done${dryRun ? " (dry run)" : ""}: watchlist=${watchlistUpdated}/${scopedWatchlist.length}, playback=${playbackUpdated}/${scopedPlayback.length}`,
  );
};

main()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await sql.end({ timeout: 5 });
  });
