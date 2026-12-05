import { auth } from "@/auth";
import { db, watchlist } from "@/db";
import { buildCachedPersonalizedHomeResponse } from "@/lib/server/home-personalized";
import { PERSONALIZED_HOME_SECTIONS } from "@/lib/personalization/personalized-home-types";
import { signedUrlCacheHeaders } from "@/lib/http-cache";
import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";

export async function GET(request: Request) {
  try {
    const session = await auth();
    const userId = session?.user?.id;

    if (!userId) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const requestedSection = new URL(request.url).searchParams.get("section");
    const section = PERSONALIZED_HOME_SECTIONS.find(
      (value) => value === requestedSection,
    );
    if (requestedSection !== null && !section) {
      return NextResponse.json({ error: "Invalid section" }, { status: 400 });
    }

    const items = await db
      .select()
      .from(watchlist)
      .where(eq(watchlist.userId, userId))
      .orderBy(watchlist.updatedAt);

    const payload = await buildCachedPersonalizedHomeResponse(
      userId,
      items,
      section,
    );

    return NextResponse.json(payload, {
      status: 200,
      headers: signedUrlCacheHeaders(),
    });
  } catch (error) {
    const cause =
      error instanceof Error && "cause" in error ? error.cause : undefined;
    console.error("Error building personalized home response:", error, cause);
    return NextResponse.json(
      { error: "Internal server error" },
      { status: 500 },
    );
  }
}
