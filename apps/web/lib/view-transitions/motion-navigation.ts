import {
  runInNavigationTransition,
  type NavigationTransitionKind,
} from "./transition-types";

/**
 * Runs a route update inside React's transition so the App Router's native
 * View Transition handles page enter/exit and shared-element morphs.
 *
 * This used to wrap the update in Motion's `animateView`, which starts its own
 * `document.startViewTransition` on top of the one the App Router already
 * drives for the navigation. The two raced: the snapshot was taken before
 * React committed the route, so the morph paired against the wrong frame and
 * back/forward navigations could be dropped entirely (the URL changed but the
 * page never advanced).
 */
export function runMotionViewNavigation(
  kind: NavigationTransitionKind,
  update: () => void,
) {
  runInNavigationTransition(kind, update);
}

export type { NavigationTransitionKind };
