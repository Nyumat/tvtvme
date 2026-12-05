import {
  getNavigationOrigin,
  prepareNavigationBack,
} from "@/lib/navigation/route-restoration";
import {
  activateMediaTransitionForHref,
  getSharedViewTransitionName,
  useActiveMediaTransitionStore,
} from "@/hooks/use-media-view-transition-name";
import type { AppRouterInstance } from "next/dist/shared/lib/app-router-context.shared-runtime";
import {
  getViewTransitionMode,
  supportsNativeViewTransitions,
} from "./capabilities";
import { runMotionViewNavigation } from "./motion-navigation";
import { prepareViewTransitionOrigin } from "./origin";
import {
  resolveRouteNavigationIntent,
  transitionTypesForRouteIntent,
} from "./route-intent";
import { useViewTransitionStore } from "./view-transition-store";
import { runWithNavigationActivity } from "@/lib/navigation/navigation-activity";

type RouterPush = Pick<AppRouterInstance, "push">;
type RouterReplace = Pick<AppRouterInstance, "replace">;
type RouterBack = Pick<AppRouterInstance, "push" | "back">;

export type NavigateOptions = {
  scroll?: boolean;
  /** Skip view transitions (e.g. canonical URL cleanup). */
  skipTransition?: boolean;
  /** Override auto-detected route intent. */
  intent?: "forward" | "lateral" | "query";
};

function markFramerDirection(direction: "forward" | "back") {
  if (getViewTransitionMode() === "framer") {
    useViewTransitionStore.getState().setDirection(direction);
  }
}

function currentLocation() {
  if (typeof window === "undefined") {
    return { pathname: "/", search: "" };
  }
  return {
    pathname: window.location.pathname,
    search: window.location.search,
  };
}

function resolveIntentForHref(href: string, options?: NavigateOptions) {
  if (options?.intent) return options.intent;

  const from = currentLocation();
  const target = new URL(
    href,
    typeof window === "undefined"
      ? "https://navigation.local/"
      : (window.location.href ??
          `https://navigation.local${from.pathname}${from.search}`),
  );
  return resolveRouteNavigationIntent(
    from.pathname,
    from.search,
    target.pathname,
    target.search,
  );
}

function runRoutedNavigation(
  kind: "forward" | "lateral" | "query" | "back",
  update: () => void,
) {
  if (kind === "back") {
    markFramerDirection("back");
  } else {
    markFramerDirection("forward");
  }

  if (!supportsNativeViewTransitions()) {
    runWithNavigationActivity(update);
    return;
  }

  prepareViewTransitionOrigin();
  runWithNavigationActivity(() =>
    runMotionViewNavigation(kind === "back" ? "back" : kind, update),
  );
}

function pushWithOptions(
  router: RouterPush,
  href: string,
  intent: "forward" | "lateral" | "query",
  scroll: boolean | undefined,
) {
  router.push(
    href,
    supportsNativeViewTransitions()
      ? {
          scroll,
          transitionTypes: [...transitionTypesForRouteIntent(intent)],
        }
      : { scroll },
  );
}

function replaceWithOptions(
  router: RouterReplace,
  href: string,
  intent: "forward" | "lateral" | "query",
  scroll: boolean | undefined,
) {
  router.replace(
    href,
    supportsNativeViewTransitions()
      ? {
          scroll,
          transitionTypes: [...transitionTypesForRouteIntent(intent)],
        }
      : { scroll },
  );
}

/** Any in-app navigation with directional enter/exit and optional shared morph. */
export function navigateToHref(
  router: RouterPush,
  href: string,
  options?: NavigateOptions,
) {
  if (options?.skipTransition) {
    runWithNavigationActivity(() =>
      router.push(href, { scroll: options.scroll }),
    );
    return;
  }

  const intent = resolveIntentForHref(href, options);
  activateMediaTransitionForHref(href);

  runRoutedNavigation(intent, () =>
    pushWithOptions(router, href, intent, options?.scroll),
  );
}

/** Catalog → detail (or detail → detail) with directional enter/exit. */
export function navigateForward(
  router: RouterPush,
  href: string,
  options?: NavigateOptions,
) {
  navigateToHref(router, href, { ...options, intent: "forward" });
}

/** Same-path query updates (filters, sort, tabs in URL) with a subtle crossfade. */
export function navigateReplaceWithTransition(
  router: RouterReplace,
  href: string,
  options?: NavigateOptions,
) {
  if (options?.skipTransition) {
    runWithNavigationActivity(() =>
      router.replace(href, { scroll: options?.scroll ?? false }),
    );
    return;
  }

  const intent = options?.intent ?? resolveIntentForHref(href, options);

  runRoutedNavigation(intent, () =>
    replaceWithOptions(router, href, intent, options?.scroll ?? false),
  );
}

/**
 * Detail → parent. Uses real browser history when the detail page was reached
 * from an in-app link so the back/forward stack stays intact (the App Router's
 * native View Transition still runs the shared-element morph). Falls back to a
 * push to the recorded origin / parent for direct loads with no history.
 */
export function navigateBack(
  router: RouterBack,
  fallbackUrl: string,
  options?: { prepareRestore?: boolean },
) {
  const currentPath =
    typeof window !== "undefined" ? window.location.pathname : "";
  const returningName = getSharedViewTransitionName(currentPath);
  if (returningName) {
    useActiveMediaTransitionStore
      .getState()
      .prepareReturningTransition(returningName);
  }
  useActiveMediaTransitionStore.getState().preparePendingTransition(null);

  const target = getNavigationOrigin() ?? fallbackUrl;
  if (options?.prepareRestore !== false) {
    prepareNavigationBack();
  }
  prepareViewTransitionOrigin();

  runRoutedNavigation("back", () => {
    if (supportsNativeViewTransitions()) {
      router.push(target, { transitionTypes: ["nav-back"], scroll: false });
    } else {
      router.push(target, { scroll: false });
    }
  });
}

/** Intercept same-origin anchor clicks from the global route handler. */
export function navigateFromAnchor(
  router: RouterPush,
  sourceElement: Element,
  href: string,
  options?: NavigateOptions,
) {
  activateMediaTransitionForHref(href, sourceElement);
  navigateToHref(router, href, options);
}
