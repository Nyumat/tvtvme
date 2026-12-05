import type { AdapterAccountType } from "@auth/core/adapters";
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  real,
  text,
  timestamp,
  unique,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

export const users = pgTable("user", {
  id: text("id")
    .primaryKey()
    .$defaultFn(() => crypto.randomUUID()),
  name: text("name"),
  email: text("email").unique(),
  emailVerified: timestamp("emailVerified", { mode: "date" }),
  image: text("image"),
  webauthnUserHandle: text("webauthnUserHandle"),
});

export const accounts = pgTable(
  "account",
  {
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    type: text("type").$type<AdapterAccountType>().notNull(),
    provider: text("provider").notNull(),
    providerAccountId: text("providerAccountId").notNull(),
    refresh_token: text("refresh_token"),
    access_token: text("access_token"),
    expires_at: integer("expires_at"),
    token_type: text("token_type"),
    scope: text("scope"),
    id_token: text("id_token"),
    session_state: text("session_state"),
  },
  (account) => [
    {
      compoundKey: primaryKey({
        columns: [account.provider, account.providerAccountId],
      }),
    },
  ],
);

export const sessions = pgTable("session", {
  sessionToken: text("sessionToken").primaryKey(),
  userId: text("userId")
    .notNull()
    .references(() => users.id, { onDelete: "cascade" }),
  expires: timestamp("expires", { mode: "date" }).notNull(),
});

export const verificationTokens = pgTable(
  "verificationToken",
  {
    identifier: text("identifier").notNull(),
    token: text("token").notNull(),
    expires: timestamp("expires", { mode: "date" }).notNull(),
  },
  (verificationToken) => [
    {
      compositePk: primaryKey({
        columns: [verificationToken.identifier, verificationToken.token],
      }),
    },
  ],
);

export const authenticators = pgTable(
  "authenticator",
  {
    credentialID: text("credentialID").notNull().unique(),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    providerAccountId: text("providerAccountId").notNull(),
    credentialPublicKey: text("credentialPublicKey").notNull(),
    counter: integer("counter").notNull(),
    credentialDeviceType: text("credentialDeviceType").notNull(),
    credentialBackedUp: boolean("credentialBackedUp").notNull(),
    transports: text("transports"),
    aaguid: text("aaguid"),
    nickname: text("nickname"),
    webauthnUserId: text("webauthnUserId"),
  },
  (authenticator) => [
    {
      compositePK: primaryKey({
        columns: [authenticator.userId, authenticator.credentialID],
      }),
    },
  ],
);

export const watchlist = pgTable(
  "watchlist",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contentId: integer("contentId").notNull(),
    mediaType: text("mediaType").notNull().$type<"movie" | "tv">(),
    contentCatalog: text("contentCatalog")
      .notNull()
      .default("tmdb")
      .$type<"tmdb" | "anime">(),
    anilistId: integer("anilistId"),
    tmdbId: integer("tmdbId"),
    status: text("status")
      .notNull()
      .default("watching")
      .$type<
        "watching" | "plan_to_watch" | "on_hold" | "dropped" | "completed"
      >(),
    lastWatchedSeason: integer("lastWatchedSeason"),
    lastWatchedEpisode: integer("lastWatchedEpisode"),
    lastWatchedAt: timestamp("lastWatchedAt", { mode: "date" }),
    dismissedAt: timestamp("dismissedAt", { mode: "date" }),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique().on(table.userId, table.contentId, table.mediaType),
    index("watchlist_user_updated_idx").on(table.userId, table.updatedAt),
    check(
      "watchlist_status_check",
      sql`${table.status} IN ('watching', 'plan_to_watch', 'on_hold', 'dropped', 'completed')`,
    ),
    check(
      "watchlist_content_catalog_check",
      sql`${table.contentCatalog} IN ('tmdb', 'anime')`,
    ),
  ],
);

export const playbackProgress = pgTable(
  "playback_progress",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    userId: text("userId")
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    contentId: integer("contentId").notNull(),
    mediaType: text("mediaType").notNull().$type<"movie" | "tv">(),
    contentCatalog: text("contentCatalog")
      .notNull()
      .default("tmdb")
      .$type<"tmdb" | "anime">(),
    anilistId: integer("anilistId"),
    tmdbId: integer("tmdbId"),
    seasonNumber: integer("seasonNumber").notNull().default(0),
    episodeNumber: integer("episodeNumber").notNull().default(0),
    watchedSeconds: real("watchedSeconds").notNull().default(0),
    durationSeconds: real("durationSeconds").notNull().default(0),
    updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    unique().on(
      table.userId,
      table.mediaType,
      table.contentId,
      table.seasonNumber,
      table.episodeNumber,
    ),
    index("playback_progress_user_updated_idx").on(
      table.userId,
      table.updatedAt,
    ),
    check(
      "playback_progress_media_type_check",
      sql`${table.mediaType} IN ('movie', 'tv')`,
    ),
    check(
      "playback_progress_content_catalog_check",
      sql`${table.contentCatalog} IN ('tmdb', 'anime')`,
    ),
  ],
);

export const userSettings = pgTable("user_settings", {
  userId: text("userId")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade" }),
  playbackAudio: text("playbackAudio").$type<"sub" | "dub" | null>(),
  playbackQuality: text("playbackQuality").$type<
    "1080p" | "720p" | "480p" | null
  >(),
  playbackEnglishSubtitles: boolean("playbackEnglishSubtitles"),
  disableHoverSound: boolean("disableHoverSound"),
  disableHeroTrailers: boolean("disableHeroTrailers"),
  ambientGlow: boolean("ambientGlow"),
  catalogCardStyle: text("catalogCardStyle").$type<
    "poster" | "backdrop" | null
  >(),
  selectedServerId: text("selectedServerId"),
  userSelectedPlaybackServer: boolean("userSelectedPlaybackServer")
    .notNull()
    .default(false),
  policyGenerationAtChoice: text("policyGenerationAtChoice"),
  vidnestContentType: text("vidnestContentType").$type<
    "movie" | "tv" | "anime" | "animepahe" | null
  >(),
  vidsrcApi: text("vidsrcApi").$type<"1" | "2" | "3" | "4" | null>(),
  subtitleAppearance: jsonb("subtitleAppearance"),
  updatedAt: timestamp("updatedAt", { mode: "date" }).notNull().defaultNow(),
});

export const featureRequests = pgTable(
  "feature_request",
  {
    id: text("id")
      .primaryKey()
      .$defaultFn(() => crypto.randomUUID()),
    title: text("title").notNull(),
    body: text("body"),
    authorUserId: text("authorUserId").references(() => users.id, {
      onDelete: "set null",
    }),
    authorName: text("authorName"),
    authorEmail: text("authorEmail"),
    authorImage: text("authorImage"),
    voterKey: text("voterKey").notNull(),
    ipHash: text("ipHash"),
    voteCount: integer("voteCount").notNull().default(1),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("feature_request_title_lower_idx").on(
      sql`lower(${table.title})`,
    ),
    index("feature_request_top_idx").on(table.voteCount, table.createdAt),
    index("feature_request_new_idx").on(table.createdAt),
    index("feature_request_voter_created_idx").on(
      table.voterKey,
      table.createdAt,
    ),
    index("feature_request_ip_created_idx").on(table.ipHash, table.createdAt),
    index("feature_request_author_idx").on(table.authorUserId),
    check(
      "feature_request_title_len",
      sql`char_length(${table.title}) between 4 and 80`,
    ),
    check(
      "feature_request_body_len",
      sql`${table.body} is null or char_length(${table.body}) <= 400`,
    ),
  ],
);

export const featureVotes = pgTable(
  "feature_vote",
  {
    requestId: text("requestId")
      .notNull()
      .references(() => featureRequests.id, { onDelete: "cascade" }),
    voterKey: text("voterKey").notNull(),
    direction: integer("direction").notNull().default(1),
    createdAt: timestamp("createdAt", { mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ columns: [table.requestId, table.voterKey] }),
    index("feature_vote_voter_created_idx").on(table.voterKey, table.createdAt),
    check("feature_vote_direction_check", sql`${table.direction} in (1, -1)`),
  ],
);
