import { BecauseYouWatchedRow } from "@/components/home/because-you-watched-row";
import { db, watchlist } from "@/db";
import { getServerSession } from "@/lib/auth/server-session";
import { buildCachedPersonalizedHomeResponse } from "@/lib/server/home-personalized";
import { eq } from "drizzle-orm";
import { connection } from "next/server";

export async function HomeBecauseYouWatchedSection() {
  // Opening the watchlist pool calls Math.random(). That has to wait until
  // request time or the home prerender aborts.
  await connection();
  const session = await getServerSession();
  const userId = session?.user?.id;
  if (!userId) {
    return null;
  }

  try {
    const items = await db
      .select()
      .from(watchlist)
      .where(eq(watchlist.userId, userId))
      .orderBy(watchlist.updatedAt);

    const payload = await buildCachedPersonalizedHomeResponse(
      userId,
      items,
      "becauseYouWatched",
    );
    if (!payload.becauseYouWatched) {
      return null;
    }

    return <BecauseYouWatchedRow initialRow={payload.becauseYouWatched} />;
  } catch (error) {
    console.error("Error building because-you-watched row:", error);
    return null;
  }
}
