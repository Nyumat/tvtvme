import {
  anibridgeTmdbSeasonKey,
  parseAniBridgeAnilistKey,
  type AniBridgeSeasonMappings,
} from "@/lib/anime/anibridge-season-segments";
import { parseMappingRange } from "@/lib/anime/mapping-ranges";
import type { MappingSegment } from "@/lib/anime/tmdb-anilist-map";
import {
  fribbTmdbSeasonNumberForRow,
  normalizeFribbTmdbShowId,
  type FribbAnimeRow,
} from "@/lib/fribb-core";

const SPECIAL_ANIME_FORMATS = new Set(["SPECIAL", "OVA"]);
const MAX_CHAIN_LENGTH = 10;

export const isSpecialAnimeFormat = (
  format: string | null | undefined,
): boolean => SPECIAL_ANIME_FORMATS.has(format ?? "");

export type SpecialSeasonMedia = {
  format?: string | null;
  title?: { english?: string | null; romaji?: string | null } | null;
  relations?: {
    edges?: ReadonlyArray<{
      relationType?: string | null;
      node?: { id?: number | null; format?: string | null } | null;
    } | null> | null;
  } | null;
};

export type SpecialSeasonGroup = {
  kind: "finale" | "specials";
  anilistIds: number[];
  label: string | null;
};

export type SpecialSeasonContext = {
  mappings: AniBridgeSeasonMappings;
  fribbRows: readonly FribbAnimeRow[];
  tmdbShowId: number;
  mediaById?: ReadonlyMap<number, SpecialSeasonMedia>;
};

export type TmdbZeroSeasonCoord = {
  tmdbEpisodeNumber: number;
  anilistEpisodeNumber: number;
};

const isOpenEndedRange = (range: string): boolean =>
  range.trim().endsWith("-") && !/\d+-\d+-$/.test(range.trim());

const expandRangeMap = (
  rangeMap: Record<string, string> | undefined,
): TmdbZeroSeasonCoord[] => {
  const coords: TmdbZeroSeasonCoord[] = [];
  for (const [sourceRange, targetSpec] of Object.entries(rangeMap ?? {})) {
    if (isOpenEndedRange(sourceRange)) continue;
    const source = parseMappingRange(sourceRange);
    const target = parseMappingRange(
      targetSpec.split("|")[0]?.split(",")[0] ?? "",
    );
    if (!source || !target) continue;

    const end = source.end ?? source.start;
    for (let episode = source.start; episode <= end; episode += 1) {
      coords.push({
        tmdbEpisodeNumber: episode,
        anilistEpisodeNumber: target.start + (episode - source.start),
      });
    }
  }
  return coords.sort(
    (left, right) => left.tmdbEpisodeNumber - right.tmdbEpisodeNumber,
  );
};

export const tmdbZeroSeasonCoordsForAnilist = (
  mappings: AniBridgeSeasonMappings,
  tmdbShowId: number,
  anilistId: number,
): TmdbZeroSeasonCoord[] =>
  expandRangeMap(
    mappings[anibridgeTmdbSeasonKey(tmdbShowId, 0)]?.[`anilist:${anilistId}`],
  );

const zeroSeasonAnilistIds = (ctx: SpecialSeasonContext): number[] => {
  const entry = ctx.mappings[anibridgeTmdbSeasonKey(ctx.tmdbShowId, 0)];
  if (!entry) return [];

  return Object.keys(entry)
    .map(parseAniBridgeAnilistKey)
    .filter((anilistId): anilistId is number => anilistId !== null)
    .map((anilistId) => ({
      anilistId,
      first:
        tmdbZeroSeasonCoordsForAnilist(
          ctx.mappings,
          ctx.tmdbShowId,
          anilistId,
        )[0]?.tmdbEpisodeNumber ?? Number.MAX_SAFE_INTEGER,
    }))
    .sort((left, right) => left.first - right.first)
    .map(({ anilistId }) => anilistId);
};

const zeroSeasonAnilistIdAt = (
  ctx: SpecialSeasonContext,
  tmdbEpisodeNumber: number,
): number | null => {
  const entry = ctx.mappings[anibridgeTmdbSeasonKey(ctx.tmdbShowId, 0)];
  for (const [target, rangeMap] of Object.entries(entry ?? {})) {
    const anilistId = parseAniBridgeAnilistKey(target);
    if (!anilistId) continue;
    if (
      expandRangeMap(rangeMap).some(
        (coord) => coord.tmdbEpisodeNumber === tmdbEpisodeNumber,
      )
    ) {
      return anilistId;
    }
  }
  return null;
};

const fribbRowsByAnilistId = new WeakMap<
  readonly FribbAnimeRow[],
  Map<number, FribbAnimeRow>
>();

const fribbRowFor = (
  fribbRows: readonly FribbAnimeRow[],
  anilistId: number,
): FribbAnimeRow | undefined => {
  let byId = fribbRowsByAnilistId.get(fribbRows);
  if (!byId) {
    byId = new Map(fribbRows.map((row) => [row.anilist_id, row]));
    fribbRowsByAnilistId.set(fribbRows, byId);
  }
  return byId.get(anilistId);
};

export const isSpecialAnilistEntry = (
  ctx: Pick<SpecialSeasonContext, "fribbRows" | "mediaById">,
  anilistId: number,
): boolean => {
  const format = ctx.mediaById?.get(anilistId)?.format;
  if (format) return isSpecialAnimeFormat(format);
  return isSpecialAnimeFormat(fribbRowFor(ctx.fribbRows, anilistId)?.type);
};

/** `undefined` when the media carries no relation data to decide from. */
const relationSequelSpecialId = (
  media: SpecialSeasonMedia | undefined,
): number | null | undefined => {
  const edges = media?.relations?.edges;
  if (!edges?.length) return undefined;

  const node = edges.find(
    (edge) =>
      edge?.relationType === "SEQUEL" &&
      isSpecialAnimeFormat(edge.node?.format) &&
      typeof edge.node?.id === "number" &&
      edge.node.id > 0,
  )?.node;
  return node?.id ?? null;
};

const nextZeroSeasonSpecialId = (
  ctx: SpecialSeasonContext,
  anilistId: number,
): number | null => {
  const last = tmdbZeroSeasonCoordsForAnilist(
    ctx.mappings,
    ctx.tmdbShowId,
    anilistId,
  ).at(-1);
  if (!last) return null;

  const next = zeroSeasonAnilistIdAt(ctx, last.tmdbEpisodeNumber + 1);
  return next !== null && isSpecialAnilistEntry(ctx, next) ? next : null;
};

const nextChainSpecialId = (
  ctx: SpecialSeasonContext,
  anilistId: number,
): number | null => {
  const fromRelations = relationSequelSpecialId(ctx.mediaById?.get(anilistId));
  return fromRelations === undefined
    ? nextZeroSeasonSpecialId(ctx, anilistId)
    : fromRelations;
};

/** Specials that directly follow `startAnilistId` in the franchise, in order. */
export const resolveSpecialSequelChain = (
  ctx: SpecialSeasonContext,
  startAnilistId: number,
): number[] => {
  const chain: number[] = [];
  let current = nextChainSpecialId(ctx, startAnilistId);
  while (
    current !== null &&
    current !== startAnilistId &&
    !chain.includes(current) &&
    chain.length < MAX_CHAIN_LENGTH
  ) {
    chain.push(current);
    current = nextChainSpecialId(ctx, current);
  }
  return chain;
};

const finaleHeadId = (
  ctx: SpecialSeasonContext,
  tailCourId: number,
): number | null => {
  const fromRelations = relationSequelSpecialId(ctx.mediaById?.get(tailCourId));
  if (fromRelations !== undefined) return fromRelations;

  const tailRow = fribbRowFor(ctx.fribbRows, tailCourId);
  if (
    !tailRow ||
    normalizeFribbTmdbShowId(tailRow.themoviedb_id) !== ctx.tmdbShowId
  ) {
    return null;
  }
  const tmdbSeason = fribbTmdbSeasonNumberForRow(tailRow);
  const tailOffset = tailRow.episode_offset?.tmdb ?? 0;

  const next = ctx.fribbRows
    .filter(
      (row) =>
        normalizeFribbTmdbShowId(row.themoviedb_id) === ctx.tmdbShowId &&
        fribbTmdbSeasonNumberForRow(row) === tmdbSeason &&
        (row.episode_offset?.tmdb ?? 0) > tailOffset,
    )
    .sort(
      (left, right) =>
        (left.episode_offset?.tmdb ?? 0) - (right.episode_offset?.tmdb ?? 0),
    )[0];
  return next && isSpecialAnilistEntry(ctx, next.anilist_id)
    ? next.anilist_id
    : null;
};

const toWords = (value: string): string[] =>
  value.trim().split(/\s+/).filter(Boolean);

const sharedWordPrefixLength = (lists: readonly string[][]): number => {
  const [first, ...rest] = lists;
  if (!first) return 0;
  let length = 0;
  while (
    length < first.length &&
    rest.every(
      (words) => words[length]?.toLowerCase() === first[length]?.toLowerCase(),
    )
  ) {
    length += 1;
  }
  return length;
};

const TRAILING_NOISE =
  /^(?:specials?|part|ova|oad|episode|ep\.?|vol\.?|volume|chapter|\(?\d+\)?|[ivx]+|[-–—:~(]+)$/i;
const LEADING_NOISE = /^[-–—:~]+$/;

const trimNoise = (words: string[]): string[] => {
  let start = 0;
  let end = words.length;
  while (end > start && TRAILING_NOISE.test(words[end - 1]!)) end -= 1;
  while (start < end && LEADING_NOISE.test(words[start]!)) start += 1;
  return words.slice(start, end);
};

const tidyCase = (value: string): string =>
  value === value.toUpperCase() && /\p{Lu}/u.test(value)
    ? value
        .toLowerCase()
        .replace(
          /(^|\s)(\p{L})/gu,
          (_, space, letter) => space + letter.toUpperCase(),
        )
    : value;

const labelFromTitles = (
  titles: readonly (string | null | undefined)[],
  franchiseTitles: readonly (string | null | undefined)[],
): string | null => {
  if (titles.length === 0 || titles.some((title) => !title?.trim())) {
    return null;
  }

  const wordLists = titles.map((title) => toWords(title!));
  let shared = trimNoise(
    wordLists[0]!.slice(
      0,
      wordLists.length === 1
        ? wordLists[0]!.length
        : sharedWordPrefixLength(wordLists),
    ),
  );

  let franchisePrefix = 0;
  for (const franchiseTitle of franchiseTitles) {
    if (!franchiseTitle?.trim()) continue;
    franchisePrefix = Math.max(
      franchisePrefix,
      sharedWordPrefixLength([shared, toWords(franchiseTitle)]),
    );
  }
  if (franchisePrefix >= shared.length) return null;

  shared = trimNoise(shared.slice(franchisePrefix));
  return shared.length > 0 ? tidyCase(shared.join(" ")) : null;
};

/**
 * Name shared by a run of specials, minus the franchise title, e.g. AniList's
 * "Attack on Titan Final Season THE FINAL CHAPTERS Special 1/2" after "Attack
 * on Titan Final Season Part 2" becomes "The Final Chapters".
 */
export const deriveSpecialGroupLabel = (
  titleCandidates: ReadonlyArray<readonly (string | null | undefined)[]>,
  franchiseTitles: readonly (string | null | undefined)[],
): string | null => {
  for (const titles of titleCandidates) {
    const label = labelFromTitles(titles, franchiseTitles);
    if (label) return label;
  }
  return null;
};

export const resolveSpecialSeasonGroups = (
  ctx: SpecialSeasonContext,
  courIds: readonly number[],
): SpecialSeasonGroup[] => {
  const groups: SpecialSeasonGroup[] = [];
  const tailCourId = courIds.at(-1);

  const finale: number[] = [];
  const head = tailCourId ? finaleHeadId(ctx, tailCourId) : null;
  if (head !== null && !courIds.includes(head)) {
    finale.push(head);
    for (const anilistId of resolveSpecialSequelChain(ctx, head)) {
      if (courIds.includes(anilistId) || finale.includes(anilistId)) break;
      finale.push(anilistId);
    }
  }

  if (finale.length > 0) {
    const media = finale.map((anilistId) => ctx.mediaById?.get(anilistId));
    const tailMedia = tailCourId ? ctx.mediaById?.get(tailCourId) : undefined;
    groups.push({
      kind: "finale",
      anilistIds: finale,
      label: deriveSpecialGroupLabel(
        [
          media.map((entry) => entry?.title?.english),
          media.map((entry) => entry?.title?.romaji),
        ],
        [tailMedia?.title?.english, tailMedia?.title?.romaji],
      ),
    });
  }

  const specials = zeroSeasonAnilistIds(ctx).filter(
    (anilistId) => !finale.includes(anilistId) && !courIds.includes(anilistId),
  );
  if (specials.length > 0) {
    groups.push({ kind: "specials", anilistIds: specials, label: "Specials" });
  }

  return groups;
};

export const tagSpecialMappingSegments = (
  segments: readonly MappingSegment[],
  fribbRows: readonly FribbAnimeRow[],
): MappingSegment[] =>
  segments.map((segment) =>
    isSpecialAnilistEntry({ fribbRows }, segment.anilistMediaId)
      ? { ...segment, isSpecial: true }
      : segment,
  );

/**
 * Bundled maps place only the first finale special inside the TMDB season;
 * later ones live in TMDB season 0. Append those so the part picker keeps
 * the whole run.
 */
export const extendMappingSegmentsWithSpecialChain = (
  segments: readonly MappingSegment[],
  ctx: SpecialSeasonContext,
): MappingSegment[] => {
  const tail = segments.at(-1);
  if (!tail?.isSpecial) return [...segments];

  const extended = [...segments];
  let endEpisode = tail.endEpisode;
  for (const anilistId of resolveSpecialSequelChain(ctx, tail.anilistMediaId)) {
    if (extended.some((segment) => segment.anilistMediaId === anilistId)) break;
    const episodeCount = Math.max(
      1,
      tmdbZeroSeasonCoordsForAnilist(ctx.mappings, ctx.tmdbShowId, anilistId)
        .length,
    );
    extended.push({
      startEpisode: endEpisode + 1,
      endEpisode: endEpisode + episodeCount,
      anilistMediaId: anilistId,
      isSpecial: true,
    });
    endEpisode += episodeCount;
  }
  return extended;
};
