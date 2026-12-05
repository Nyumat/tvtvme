"use client";

import {
  navigateBack,
  navigateForward,
  navigateReplaceWithTransition,
  navigateToHref,
  type NavigateOptions,
} from "@/lib/view-transitions/navigate";
import { useRouter } from "next/navigation";
import { useMemo } from "react";

/** Router helpers that always run through the view transition layer. */
export function useTransitionRouter() {
  const router = useRouter();

  return useMemo(
    () => ({
      push: (href: string, options?: NavigateOptions) =>
        navigateToHref(router, href, options),
      replace: (href: string, options?: NavigateOptions) =>
        navigateReplaceWithTransition(router, href, options),
      forward: (href: string, options?: NavigateOptions) =>
        navigateForward(router, href, options),
      back: (fallbackUrl: string, options?: { prepareRestore?: boolean }) =>
        navigateBack(router, fallbackUrl, options),
      prefetch: router.prefetch.bind(router),
    }),
    [router],
  );
}
