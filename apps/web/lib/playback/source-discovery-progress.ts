import type { ScrapeItem } from "@/lib/scrape/types";
import type { SourceOverlayItem } from "@/lib/scrape/source-overlay";

export const foundSourceItems = (items: readonly ScrapeItem[]) =>
  items.filter((item) => item.status === "success");

export function scrapeSources(
  items: readonly SourceOverlayItem[],
): SourceOverlayItem[] {
  return items.filter((item) => item.kind === "scrape");
}

export function checkedSourceCount(
  items: readonly SourceOverlayItem[],
): number {
  return scrapeSources(items).filter(
    (item) => item.status !== "waiting" && item.status !== "skipped",
  ).length;
}

export function sourceDiscoveryMessage(
  items: readonly SourceOverlayItem[],
): string {
  const sources = scrapeSources(items);
  return `Checking ${checkedSourceCount(items)} of ${sources.length} proxy sources`;
}
