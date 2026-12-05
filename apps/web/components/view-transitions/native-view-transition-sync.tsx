"use client";

import { finishViewTransitionSettle } from "@/lib/view-transitions/transition-lifecycle";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect } from "react";

/** React runs passive effects after native animations finish. */
export function NativeViewTransitionSync() {
  const pathname = usePathname();
  const search = useSearchParams().toString();

  useEffect(() => {
    finishViewTransitionSettle();
  }, [pathname, search]);

  return null;
}
