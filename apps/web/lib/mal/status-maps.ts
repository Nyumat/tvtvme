/**
 * Pure status mapping helpers — safe for client and server bundles.
 *
 * The local watchlist status is a 1:1 mirror of MAL's five list statuses, so
 * these mappings are a lossless bijection in both directions.
 */

import { match } from "ts-pattern";

import type { WatchlistStatus } from "@/lib/domain/watchlist";
import type { MalListStatus } from "./constants";

export function mapMalStatusToWatchlistStatus(
  malStatus?: string,
): WatchlistStatus {
  return match(malStatus)
    .with("completed", () => "completed" as const)
    .with("plan_to_watch", () => "plan_to_watch" as const)
    .with("on_hold", () => "on_hold" as const)
    .with("dropped", () => "dropped" as const)
    .with("watching", () => "watching" as const)
    .otherwise(() => "watching");
}

export function mapWatchlistStatusToMalStatus(
  status: WatchlistStatus,
): MalListStatus {
  return match(status)
    .with("completed", () => "completed" as const)
    .with("plan_to_watch", () => "plan_to_watch" as const)
    .with("on_hold", () => "on_hold" as const)
    .with("dropped", () => "dropped" as const)
    .with("watching", () => "watching" as const)
    .exhaustive();
}
