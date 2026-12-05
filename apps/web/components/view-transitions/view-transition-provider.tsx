"use client";

import {
  getSharedViewTransitionName,
  useActiveMediaTransitionStore,
} from "@/hooks/use-media-view-transition-name";
import { prepareNavigationBack } from "@/lib/navigation/route-restoration";
import { getViewTransitionMode } from "@/lib/view-transitions/capabilities";
import { prepareViewTransitionOrigin } from "@/lib/view-transitions/origin";
import { runInNavigationTransition } from "@/lib/view-transitions/transition-types";
import { useViewTransitionMode } from "@/lib/view-transitions/use-view-transition-mode";
import { useViewTransitionStore } from "@/lib/view-transitions/view-transition-store";
import { LayoutGroup } from "framer-motion";
import { Suspense, useEffect, type ReactNode } from "react";
import { NativeViewTransitionSync } from "./native-view-transition-sync";

type ViewTransitionProviderProps = {
  children: ReactNode;
};

function ViewTransitionProviderBody({ children }: ViewTransitionProviderProps) {
  return (
    <>
      <Suspense fallback={null}>
        <NativeViewTransitionSync />
      </Suspense>
      {children}
    </>
  );
}

/**
 * Wires browser-back transition types (native) and direction hints (Framer fallback).
 * LayoutGroup is only mounted when Framer fallback drives shared layoutId morphs.
 */
export function ViewTransitionProvider({
  children,
}: ViewTransitionProviderProps) {
  const mode = useViewTransitionMode();

  useEffect(() => {
    document.documentElement.dataset.viewTransitionMode = mode;
    return () => {
      delete document.documentElement.dataset.viewTransitionMode;
    };
  }, [mode]);

  useEffect(() => {
    const onPopState = () => {
      const currentPath =
        typeof window !== "undefined" ? window.location.pathname : "";
      const returningName = getSharedViewTransitionName(currentPath);
      if (returningName) {
        useActiveMediaTransitionStore
          .getState()
          .prepareReturningTransition(returningName);
      }
      useActiveMediaTransitionStore.getState().preparePendingTransition(null);

      if (getViewTransitionMode() === "native") {
        prepareViewTransitionOrigin();
        runInNavigationTransition("back", prepareNavigationBack);
        return;
      }

      useViewTransitionStore.getState().setDirection("back");
      prepareNavigationBack();
    };

    window.addEventListener("popstate", onPopState, { capture: true });
    return () =>
      window.removeEventListener("popstate", onPopState, { capture: true });
  }, []);

  if (mode === "framer") {
    return (
      <LayoutGroup id="tvtvme-view-transitions">
        <ViewTransitionProviderBody>{children}</ViewTransitionProviderBody>
      </LayoutGroup>
    );
  }

  return <ViewTransitionProviderBody>{children}</ViewTransitionProviderBody>;
}
