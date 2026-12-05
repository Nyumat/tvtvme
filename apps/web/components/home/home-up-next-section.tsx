import { UpNextInboxRow } from "@/components/home/up-next-inbox-row";
import { db, watchlist } from "@/db";
import { getServerSession } from "@/lib/auth/server-session";
import {
  parsePersonalizedHomeResponse,
  type PersonalizedHomeData,
} from "@/lib/personalization/personalized-home-types";
import { buildCachedPersonalizedHomeResponse } from "@/lib/server/home-personalized";
import { eq } from "drizzle-orm";
import { connection } from "next/server";

/** Paints the row on the server so the rows below don't shift on load. */
export async function HomeUpNextSection() {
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
      "upNext",
    );
    if (payload.upNext.length === 0) {
      return null;
    }

    const initialData: PersonalizedHomeData =
      parsePersonalizedHomeResponse(payload);
    return <UpNextInboxRow initialData={initialData} />;
  } catch (error) {
    console.error("Error building up-next row:", error);
    return null;
  }
}
