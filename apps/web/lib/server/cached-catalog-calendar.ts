import "server-only";

import { cache } from "react";

import { applyHubDayCacheLife } from "@/lib/server/route-cache-life";

const formatUtcIsoDate = (date: Date): string => {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
};

const readCachedTodayIsoDateUtc = async (): Promise<string> => {
  "use cache";
  applyHubDayCacheLife();
  return formatUtcIsoDate(new Date());
};

/** UTC calendar day for catalog filters — prerender-safe via daily cache. */
export const getCachedTodayIsoDateUtc = cache(readCachedTodayIsoDateUtc);

const readCachedRollingYearDateRangeUtc = async (): Promise<{
  gte: string;
  lte: string;
}> => {
  "use cache";
  applyHubDayCacheLife();
  const lte = formatUtcIsoDate(new Date());
  const end = new Date(`${lte}T00:00:00.000Z`);
  const start = new Date(end);
  start.setUTCDate(start.getUTCDate() - 365);
  return { gte: formatUtcIsoDate(start), lte };
};

export const getCachedRollingYearDateRangeUtc = cache(
  readCachedRollingYearDateRangeUtc,
);

const readCachedAcclaimedHubMovieReleaseDateLte = async (
  minAgeDays = 540,
): Promise<string> => {
  "use cache";
  applyHubDayCacheLife();
  const today = formatUtcIsoDate(new Date());
  const cutoff = new Date(`${today}T00:00:00.000Z`);
  cutoff.setUTCDate(cutoff.getUTCDate() - minAgeDays);
  return formatUtcIsoDate(cutoff);
};

export const getCachedAcclaimedHubMovieReleaseDateLte = cache(
  readCachedAcclaimedHubMovieReleaseDateLte,
);
