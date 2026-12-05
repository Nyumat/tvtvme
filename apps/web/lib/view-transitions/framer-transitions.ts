import type { Transition, Variants } from "framer-motion";

export type ViewTransitionDirection = "forward" | "back" | "none";

export const FRAMER_PAGE_EASE: Transition["ease"] = [0.16, 1, 0.3, 1];

export const FRAMER_PAGE_TRANSITION: Transition = {
  duration: 0.24,
  ease: FRAMER_PAGE_EASE,
};

export const FRAMER_MEDIA_TRANSITION: Transition = {
  type: "spring",
  stiffness: 320,
  damping: 34,
  mass: 0.85,
};

export const framerPageVariants: Variants = {
  initial: (direction: ViewTransitionDirection) => ({
    opacity: 0,
    x: direction === "back" ? -14 : direction === "forward" ? 14 : 0,
  }),
  animate: { opacity: 1, x: 0 },
};
