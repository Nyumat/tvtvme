import { NextResponse } from "next/server";

/** Old clients must not restore or write account preferences. */
export function GET() {
  return NextResponse.json(
    { error: "Saved app preferences are no longer supported" },
    { status: 410 },
  );
}

export const PATCH = GET;
