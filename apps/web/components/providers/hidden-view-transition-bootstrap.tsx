"use client";

import { installHiddenViewTransitionGuard } from "@/lib/view-transitions/hidden-transition-guard";

if (typeof window !== "undefined") {
  installHiddenViewTransitionGuard();
}

export const HiddenViewTransitionBootstrap = () => null;
