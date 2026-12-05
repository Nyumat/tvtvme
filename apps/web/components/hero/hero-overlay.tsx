"use client";

import { HERO_STATIC_OVERLAY } from "@/lib/hero-overlay-gradient";
import { motion, type Transition } from "framer-motion";

export const HERO_MEDIA_TRANSITION: Transition = {
  duration: 1.4,
  ease: "easeInOut",
};

/** CSS opacity transition — keep in sync with {@link HERO_MEDIA_TRANSITION}. */
export const HERO_MEDIA_OPACITY_TRANSITION_CLASS =
  "transition-opacity duration-[1400ms] ease-in-out";

export const HERO_AMBIENT_VIDEO_MASK =
  "linear-gradient(to top, transparent 0%, black 34%)";

export function HeroMediaOverlay() {
  return (
    <motion.div
      aria-hidden
      className="pointer-events-none absolute inset-0 z-10"
      style={{ backgroundImage: HERO_STATIC_OVERLAY }}
      initial={false}
      animate={{ opacity: 1 }}
      transition={HERO_MEDIA_TRANSITION}
    />
  );
}
