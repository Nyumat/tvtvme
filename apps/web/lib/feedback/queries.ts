import "server-only";

import { cookies, headers } from "next/headers";
import { and, desc, eq, gte, sql } from "drizzle-orm";
import { auth } from "@/auth";
import { db, featureRequests, featureVotes, users } from "@/db";
import type {
  FeedbackItem,
  FeedbackPoster,
  FeedbackPostResult,
  FeedbackSort,
  FeedbackVote,
  FeedbackVoteResult,
} from "@/lib/feedback/types";
import {
  FEATURE_LIST_LIMIT,
  FEATURE_POSTS_PER_IP_PER_DAY,
  FEATURE_POSTS_PER_VOTER_PER_DAY,
  featureAgeLabel,
  hashRateKey,
  hiddenAuthor,
  isFeedbackModerator,
  isVoterToken,
  parseFeatureDraft,
  requestIp,
} from "@/lib/feedback/validate";

const VOTER_COOKIE = "nf_voter";
const VOTER_MAX_AGE_SECONDS = 60 * 60 * 24 * 400;
const DAY_MS = 24 * 60 * 60 * 1000;
const REQUEST_ID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const cookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  secure: process.env.NODE_ENV === "production",
  path: "/",
  maxAge: VOTER_MAX_AGE_SECONDS,
};

function rateSecret(): string {
  return (
    process.env.AUTH_SECRET ?? process.env.NEXTAUTH_SECRET ?? "tvtvme-feedback"
  );
}

async function readVoterKey(): Promise<string | null> {
  const session = await auth();
  const userId = session?.user?.id;
  if (userId) {
    return `user:${userId}`;
  }
  const jar = await cookies();
  const token = jar.get(VOTER_COOKIE)?.value;
  if (token && isVoterToken(token)) {
    return `anon:${token}`;
  }
  return null;
}

async function readSignedInAuthor() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return null;
  }
  const [user] = await db
    .select({
      id: users.id,
      name: users.name,
      email: users.email,
      image: users.image,
    })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return hiddenAuthor(
    user ?? {
      id: userId,
      name: session.user.name,
      email: session.user.email,
      image: session.user.image,
    },
  );
}

async function ensureVoterKey(): Promise<string> {
  const existing = await readVoterKey();
  if (existing) {
    return existing;
  }
  const token = crypto.randomUUID();
  const jar = await cookies();
  jar.set(VOTER_COOKIE, token, cookieOptions);
  return `anon:${token}`;
}

function asVote(value: unknown): FeedbackVote {
  const direction = Number(value);
  if (direction === 1) {
    return "up";
  }
  if (direction === -1) {
    return "down";
  }
  return null;
}

function postgresCode(error: unknown): string | null {
  const seen = new Set<unknown>();
  let current: unknown = error;
  while (current && typeof current === "object" && !seen.has(current)) {
    seen.add(current);
    if ("code" in current && typeof current.code === "string") {
      return current.code;
    }
    current = "cause" in current ? current.cause : undefined;
  }
  return null;
}

async function postsSince(
  column: typeof featureRequests.voterKey | typeof featureRequests.ipHash,
  value: string,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({ total: sql<number>`count(*)::int` })
    .from(featureRequests)
    .where(and(eq(column, value), gte(featureRequests.createdAt, since)));
  return Number(row?.total ?? 0);
}

export async function viewerIsModerator(): Promise<boolean> {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return false;
  }
  const [user] = await db
    .select({ email: users.email })
    .from(users)
    .where(eq(users.id, userId))
    .limit(1);
  return isFeedbackModerator(user?.email ?? session.user.email);
}

function toFeedbackItem(
  row: {
    id: string;
    title: string;
    body: string | null;
    voteCount: number;
    createdAt: Date;
    vote: unknown;
  },
  now: Date,
): FeedbackItem {
  return {
    id: row.id,
    title: row.title,
    body: row.body,
    voteCount: row.voteCount,
    vote: asVote(row.vote),
    ageLabel: featureAgeLabel(row.createdAt, now),
  };
}

function featurePoster(row: {
  authorName: string | null;
  authorEmail: string | null;
  authorImage: string | null;
}): FeedbackPoster | null {
  if (
    row.authorName == null &&
    row.authorEmail == null &&
    row.authorImage == null
  ) {
    return null;
  }
  return {
    name: row.authorName,
    email: row.authorEmail,
    image: row.authorImage,
  };
}

export async function listFeatureRequests(sort: FeedbackSort): Promise<{
  items: FeedbackItem[];
  canModerate: boolean;
}> {
  const [voterKey, canModerate] = await Promise.all([
    readVoterKey(),
    viewerIsModerator(),
  ]);
  const vote = voterKey
    ? sql<number | null>`(
        select ${featureVotes.direction}
        from ${featureVotes}
        where ${featureVotes.requestId} = ${featureRequests.id}
          and ${featureVotes.voterKey} = ${voterKey}
        limit 1
      )`
    : sql<number | null>`null`;
  const order =
    sort === "new"
      ? [desc(featureRequests.createdAt)]
      : [desc(featureRequests.voteCount), desc(featureRequests.createdAt)];
  const now = new Date();

  if (canModerate) {
    const rows = await db
      .select({
        id: featureRequests.id,
        title: featureRequests.title,
        body: featureRequests.body,
        voteCount: featureRequests.voteCount,
        createdAt: featureRequests.createdAt,
        authorName: featureRequests.authorName,
        authorEmail: featureRequests.authorEmail,
        authorImage: featureRequests.authorImage,
        vote,
      })
      .from(featureRequests)
      .orderBy(...order)
      .limit(FEATURE_LIST_LIMIT);
    return {
      canModerate,
      items: rows.map((row) => ({
        ...toFeedbackItem(row, now),
        poster: featurePoster(row),
      })),
    };
  }

  const rows = await db
    .select({
      id: featureRequests.id,
      title: featureRequests.title,
      body: featureRequests.body,
      voteCount: featureRequests.voteCount,
      createdAt: featureRequests.createdAt,
      vote,
    })
    .from(featureRequests)
    .orderBy(...order)
    .limit(FEATURE_LIST_LIMIT);
  return {
    canModerate,
    items: rows.map((row) => toFeedbackItem(row, now)),
  };
}

export async function createFeatureRequest(input: {
  title: unknown;
  body: unknown;
  website: unknown;
}): Promise<FeedbackPostResult> {
  const parsed = parseFeatureDraft(input);
  if (!parsed.ok) {
    return parsed;
  }
  if (parsed.ignored) {
    return { ok: true, ignored: true };
  }

  const [voterKey, author] = await Promise.all([
    ensureVoterKey(),
    readSignedInAuthor(),
  ]);
  const since = new Date(Date.now() - DAY_MS);
  const voterPosts = await postsSince(
    featureRequests.voterKey,
    voterKey,
    since,
  );
  if (voterPosts >= FEATURE_POSTS_PER_VOTER_PER_DAY) {
    return { ok: false, error: "Slow down and try again in a little while." };
  }

  const headerList = await headers();
  const ip = requestIp(headerList);
  const ipHash = ip ? hashRateKey(ip, rateSecret()) : null;
  if (ipHash) {
    const ipPosts = await postsSince(featureRequests.ipHash, ipHash, since);
    if (ipPosts >= FEATURE_POSTS_PER_IP_PER_DAY) {
      return { ok: false, error: "Slow down and try again in a little while." };
    }
  }

  try {
    await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(featureRequests)
        .values({
          title: parsed.draft.title,
          body: parsed.draft.body,
          authorUserId: author?.userId ?? null,
          authorName: author?.name ?? null,
          authorEmail: author?.email ?? null,
          authorImage: author?.image ?? null,
          voterKey,
          ipHash,
          voteCount: 1,
        })
        .returning({ id: featureRequests.id });
      if (!created) {
        throw new Error("feature request insert returned no row");
      }
      await tx.insert(featureVotes).values({
        requestId: created.id,
        voterKey,
        direction: 1,
      });
    });
  } catch (error) {
    if (postgresCode(error) === "23505") {
      return {
        ok: false,
        error: "That request is already on the board. Vote for it.",
      };
    }
    return { ok: false, error: "Could not save that. Try again." };
  }

  return { ok: true };
}

export async function toggleFeatureVote(
  requestId: string,
  choice: Exclude<FeedbackVote, null>,
): Promise<FeedbackVoteResult> {
  if (!REQUEST_ID_RE.test(requestId)) {
    return { ok: false, error: "That request is gone." };
  }
  const direction = choice === "up" ? 1 : -1;
  const voterKey = await ensureVoterKey();

  try {
    return await db.transaction(async (tx) => {
      const [existing] = await tx
        .select({ direction: featureVotes.direction })
        .from(featureVotes)
        .where(
          and(
            eq(featureVotes.requestId, requestId),
            eq(featureVotes.voterKey, voterKey),
          ),
        )
        .limit(1);

      let delta = direction;
      let vote: FeedbackVote = choice;
      if (!existing) {
        await tx.insert(featureVotes).values({
          requestId,
          voterKey,
          direction,
        });
      } else if (existing.direction === direction) {
        await tx
          .delete(featureVotes)
          .where(
            and(
              eq(featureVotes.requestId, requestId),
              eq(featureVotes.voterKey, voterKey),
            ),
          );
        delta = -direction;
        vote = null;
      } else {
        await tx
          .update(featureVotes)
          .set({ direction })
          .where(
            and(
              eq(featureVotes.requestId, requestId),
              eq(featureVotes.voterKey, voterKey),
            ),
          );
        delta = direction - existing.direction;
      }

      const [row] = await tx
        .update(featureRequests)
        .set({
          voteCount: sql`${featureRequests.voteCount} + ${delta}`,
        })
        .where(eq(featureRequests.id, requestId))
        .returning({ voteCount: featureRequests.voteCount });
      if (!row) {
        throw new Error("feature request missing");
      }
      return { ok: true as const, vote, voteCount: row.voteCount };
    });
  } catch (error) {
    if (postgresCode(error) === "23503") {
      return { ok: false, error: "That request is gone." };
    }
    return { ok: false, error: "Could not save that vote. Try again." };
  }
}

export async function updateFeatureRequest(
  requestId: string,
  input: { title: unknown; body: unknown },
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await viewerIsModerator())) {
    return { ok: false, error: "You can't change that." };
  }
  if (!REQUEST_ID_RE.test(requestId)) {
    return { ok: false, error: "That request is gone." };
  }

  const parsed = parseFeatureDraft({
    title: input.title,
    body: input.body,
    website: "",
  });
  if (!parsed.ok) {
    return parsed;
  }
  if (parsed.ignored) {
    return { ok: false, error: "Could not save that. Try again." };
  }

  try {
    const updated = await db
      .update(featureRequests)
      .set({
        title: parsed.draft.title,
        body: parsed.draft.body,
      })
      .where(eq(featureRequests.id, requestId))
      .returning({ id: featureRequests.id });
    if (!updated.length) {
      return { ok: false, error: "That request is gone." };
    }
  } catch (error) {
    if (postgresCode(error) === "23505") {
      return {
        ok: false,
        error: "That request is already on the board. Vote for it.",
      };
    }
    return { ok: false, error: "Could not save that. Try again." };
  }

  return { ok: true };
}

export async function deleteFeatureRequest(
  requestId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  if (!(await viewerIsModerator())) {
    return { ok: false, error: "You can't change that." };
  }
  if (!REQUEST_ID_RE.test(requestId)) {
    return { ok: false, error: "That request is gone." };
  }

  try {
    const deleted = await db
      .delete(featureRequests)
      .where(eq(featureRequests.id, requestId))
      .returning({ id: featureRequests.id });
    if (!deleted.length) {
      return { ok: false, error: "That request is gone." };
    }
  } catch {
    return { ok: false, error: "Could not delete that. Try again." };
  }

  return { ok: true };
}
