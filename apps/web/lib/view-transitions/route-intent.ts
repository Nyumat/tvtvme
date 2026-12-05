import { match } from "ts-pattern";

const DETAIL_PATH =
  /^\/(?:movies|tvshows|anime|collection|person)\/[^/?#]+(?:\/[^/?#]+)?$/;

const TOP_LEVEL_SECTION =
  /^\/(?:movies|tvshows|anime|people|search|watchlist|history|settings|login)(?:\/|$)/;

function normalizePath(path: string) {
  if (!path || path === "/") return "/";
  return path.endsWith("/") && path.length > 1 ? path.slice(0, -1) : path;
}

export function isMediaDetailPath(pathname: string) {
  return DETAIL_PATH.test(normalizePath(pathname));
}

export type RouteNavigationIntent = "forward" | "lateral" | "query";

/** Classifies same-origin navigations for transition styling. */
export function resolveRouteNavigationIntent(
  fromPathname: string,
  fromSearch: string,
  toPathname: string,
  toSearch: string,
): RouteNavigationIntent {
  const fromPath = normalizePath(fromPathname);
  const toPath = normalizePath(toPathname);

  if (fromPath === toPath) {
    return fromSearch === toSearch ? "forward" : "query";
  }

  const fromDepth = fromPath.split("/").filter(Boolean).length;
  const toDepth = toPath.split("/").filter(Boolean).length;
  const fromTopLevel = TOP_LEVEL_SECTION.test(fromPath);
  const toTopLevel = TOP_LEVEL_SECTION.test(toPath);

  if (fromTopLevel && toTopLevel && fromDepth <= 1 && toDepth <= 1) {
    return "lateral";
  }

  return "forward";
}

export function transitionTypesForRouteIntent(
  intent: RouteNavigationIntent,
): readonly string[] {
  return match(intent)
    .with("lateral", () => ["nav-lateral"])
    .with("query", () => ["nav-query"])
    .with("forward", () => ["nav-forward"])
    .exhaustive();
}
