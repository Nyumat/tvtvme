export type ViewTransitionMode = "native" | "framer";

/** React needs transition classes as well as the first-generation SPA API. */
export function supportsNativeViewTransitions(): boolean {
  if (typeof document === "undefined") return false;
  return (
    typeof document.startViewTransition === "function" &&
    typeof CSS !== "undefined" &&
    typeof CSS.supports === "function" &&
    CSS.supports("view-transition-class", "nav-forward")
  );
}

export function prefersReducedViewMotion(): boolean {
  if (typeof window === "undefined") return false;
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** CSS handles reduced motion without remounting the route or its player. */
export function getViewTransitionMode(): ViewTransitionMode {
  return supportsNativeViewTransitions() ? "native" : "framer";
}
