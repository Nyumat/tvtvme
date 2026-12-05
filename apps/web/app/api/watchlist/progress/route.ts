import { auth } from "@/auth";
import { db, playbackProgress, watchlist } from "@/db";
import { catalogFieldsForWrite } from "@/lib/content/content-catalog";
import { scrobbleToMal } from "@/lib/mal/sync";
import { progressShouldClearContinueWatchingDismissal } from "@/lib/playback/continue-watching-dismiss";
import { upsertUserPlaybackProgress } from "@/lib/server/playback-progress";
import { eq, and } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";

const titleSchema = z.object({
  contentId: z.number().int().positive(),
  mediaType: z.enum(["movie", "tv"]),
});

const updateProgressSchema = titleSchema.extend({
  seasonNumber: z.number().int().positive().optional(),
  episodeNumber: z.number().int().positive().optional(),
  anilistId: z.number().int().positive().optional(),
  contentCatalog: z.enum(["tmdb", "anime"]).optional(),
  tmdbId: z.number().int().positive().optional(),
  episodeCompleted: z.boolean().optional(),
  watchedSeconds: z.number().nonnegative().optional(),
  durationSeconds: z.number().positive().optional(),
});

export async function POST(request: NextRequest) {
  try {
    const session = await auth();

    if (!session?.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const body = await request.json();
    const validatedData = updateProgressSchema.parse(body);

    if (validatedData.mediaType === "tv") {
      if (
        validatedData.seasonNumber === undefined ||
        validatedData.episodeNumber === undefined
      ) {
        return NextResponse.json(
          { error: "Season and episode numbers are required for TV shows" },
          { status: 400 },
        );
      }
    }

    const catalogFields = catalogFieldsForWrite({
      mediaType: validatedData.mediaType,
      contentId: validatedData.contentId,
      contentCatalog: validatedData.contentCatalog,
      anilistId: validatedData.anilistId,
      tmdbId: validatedData.tmdbId,
    });

    const savePlayback = (updatedAt?: number, pinUpdatedAt = false) => {
      if (
        validatedData.watchedSeconds == null ||
        validatedData.durationSeconds == null
      ) {
        return Promise.resolve();
      }

      return upsertUserPlaybackProgress(
        session.user.id,
        {
          mediaType: validatedData.mediaType,
          contentId: validatedData.contentId,
          seasonNumber: validatedData.seasonNumber,
          episodeNumber: validatedData.episodeNumber,
          contentCatalog: catalogFields.contentCatalog,
          anilistId: catalogFields.anilistId,
          tmdbId: catalogFields.tmdbId,
        },
        {
          watched: validatedData.watchedSeconds,
          duration: validatedData.durationSeconds,
        },
        updatedAt == null ? undefined : { updatedAt, pinUpdatedAt },
      );
    };

    const existing = await db
      .select()
      .from(watchlist)
      .where(
        and(
          eq(watchlist.userId, session.user.id),
          eq(watchlist.contentId, validatedData.contentId),
          eq(watchlist.mediaType, validatedData.mediaType),
        ),
      )
      .limit(1);

    const current = existing[0];
    if (
      current?.dismissedAt &&
      !progressShouldClearContinueWatchingDismissal({
        dismissedAt: current.dismissedAt,
        mediaType: validatedData.mediaType,
        seasonNumber: validatedData.seasonNumber,
        episodeNumber: validatedData.episodeNumber,
        lastWatchedSeason: current.lastWatchedSeason,
        lastWatchedEpisode: current.lastWatchedEpisode,
      })
    ) {
      await savePlayback(current.dismissedAt.getTime(), true);
      return NextResponse.json({ item: current }, { status: 200 });
    }

    await savePlayback();

    if (existing.length > 0) {
      const updateData: {
        lastWatchedSeason?: number | null;
        lastWatchedEpisode?: number | null;
        lastWatchedAt: Date;
        updatedAt: Date;
        dismissedAt?: null;
      } = {
        lastWatchedAt: new Date(),
        updatedAt: new Date(),
        dismissedAt: null,
      };

      if (validatedData.mediaType === "tv") {
        updateData.lastWatchedSeason = validatedData.seasonNumber!;
        updateData.lastWatchedEpisode = validatedData.episodeNumber!;
      }

      const [updatedItem] = await db
        .update(watchlist)
        .set({
          ...updateData,
          contentCatalog: catalogFields.contentCatalog,
          anilistId: catalogFields.anilistId,
          tmdbId: catalogFields.tmdbId,
        })
        .where(eq(watchlist.id, existing[0].id))
        .returning();

      void scrobbleToMal(session.user.id, {
        tmdbId: validatedData.contentId,
        mediaType: validatedData.mediaType,
        seasonNumber: validatedData.seasonNumber,
        episodeNumber: validatedData.episodeNumber,
        episodeCompleted: validatedData.episodeCompleted === true,
        anilistId: validatedData.anilistId,
      });

      return NextResponse.json({ item: updatedItem }, { status: 200 });
    }

    const [newItem] = await db
      .insert(watchlist)
      .values({
        userId: session.user.id,
        contentId: validatedData.contentId,
        mediaType: validatedData.mediaType,
        contentCatalog: catalogFields.contentCatalog,
        anilistId: catalogFields.anilistId,
        tmdbId: catalogFields.tmdbId,
        status: "watching",
        lastWatchedSeason:
          validatedData.mediaType === "tv" ? validatedData.seasonNumber! : null,
        lastWatchedEpisode:
          validatedData.mediaType === "tv"
            ? validatedData.episodeNumber!
            : null,
        lastWatchedAt: new Date(),
      })
      .returning();

    void scrobbleToMal(session.user.id, {
      tmdbId: validatedData.contentId,
      mediaType: validatedData.mediaType,
      seasonNumber: validatedData.seasonNumber,
      episodeNumber: validatedData.episodeNumber,
      episodeCompleted: validatedData.episodeCompleted === true,
      anilistId: validatedData.anilistId,
    });

    return NextResponse.json({ item: newItem }, { status: 201 });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return NextResponse.json(
        { error: "Invalid input", details: error.errors },
        { status: 400 },
      );
    }

    console.error("Error updating watch progress:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  const userId = (await auth())?.user?.id;
  if (!userId) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const title = titleSchema.safeParse(await request.json().catch(() => null));
  if (!title.success) {
    return NextResponse.json({ error: "Invalid input" }, { status: 400 });
  }

  const { contentId, mediaType } = title.data;
  try {
    await db.transaction(async (tx) => {
      await tx
        .delete(playbackProgress)
        .where(
          and(
            eq(playbackProgress.userId, userId),
            eq(playbackProgress.contentId, contentId),
            eq(playbackProgress.mediaType, mediaType),
          ),
        );
      await tx
        .update(watchlist)
        .set({
          lastWatchedAt: null,
          lastWatchedSeason: null,
          lastWatchedEpisode: null,
          dismissedAt: null,
        })
        .where(
          and(
            eq(watchlist.userId, userId),
            eq(watchlist.contentId, contentId),
            eq(watchlist.mediaType, mediaType),
          ),
        );
    });
    return new NextResponse(null, { status: 204 });
  } catch (error) {
    console.error("Error removing watch history:", error);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
