"use client";

import { useCallback, useEffect, useRef } from "react";
import { flushSync } from "react-dom";
import { create } from "zustand";

const MEDIA_DETAIL_ROUTE = /^\/(movies|tvshows|anime)\/([^/?#]+)/;
const PERSON_DETAIL_ROUTE = /^\/person\/([^/?#]+)/;
export const VT_INSTANCE_ATTR = "data-vt-instance-id";

function createInstanceId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) {
    return crypto.randomUUID();
  }
  return `vt-${Math.random().toString(36).slice(2, 11)}`;
}

function extractPath(hrefOrPath: string) {
  if (hrefOrPath.startsWith("http")) {
    try {
      return new URL(hrefOrPath).pathname;
    } catch {
      return hrefOrPath;
    }
  }
  return hrefOrPath.split("?")[0] ?? hrefOrPath;
}

/** Stable shared-element id for catalog card → detail hero morphs. */
export function getMediaViewTransitionName(
  hrefOrPath: string | null | undefined,
): string | null {
  if (!hrefOrPath) return null;

  const path = extractPath(hrefOrPath);
  const match = path.match(MEDIA_DETAIL_ROUTE);
  if (!match) return null;

  return `media-${match[1]}-${match[2]}`;
}

/** Stable shared-element id for cast card → person profile morphs. */
export function getPersonViewTransitionName(
  hrefOrPath: string | null | undefined,
): string | null {
  if (!hrefOrPath) return null;

  const path = extractPath(hrefOrPath);
  const match = path.match(PERSON_DETAIL_ROUTE);
  if (!match) return null;

  return `person-${match[1]}`;
}

/** Media or person shared-element name for the active navigation target. */
export function getSharedViewTransitionName(
  hrefOrPath: string | null | undefined,
): string | null {
  return (
    getMediaViewTransitionName(hrefOrPath) ??
    getPersonViewTransitionName(hrefOrPath)
  );
}

function normalizeHref(href: string) {
  try {
    const url = href.startsWith("http")
      ? new URL(href)
      : new URL(href, "https://placeholder.local");
    return `${url.pathname}${url.search}`;
  } catch {
    return href;
  }
}

function resolveInstanceId(sourceElement?: Element | null) {
  if (!(sourceElement instanceof Element)) return null;
  const host = sourceElement.closest(`[${VT_INSTANCE_ATTR}]`);
  return host?.getAttribute(VT_INSTANCE_ATTR) ?? null;
}

/** Ensures the clicked card claims the shared morph name before navigation runs. */
export function activateMediaTransitionForHref(
  href: string,
  sourceElement?: Element | null,
) {
  const sharedName = getSharedViewTransitionName(normalizeHref(href));
  if (!sharedName) {
    useActiveMediaTransitionStore.getState().preparePendingTransition(null);
    return;
  }

  // Record the destination morph name before navigation commits so the
  // incoming loading fallback can claim it even while `usePathname` still
  // reports the outgoing route.
  useActiveMediaTransitionStore.getState().preparePendingTransition(sharedName);

  const instanceId = resolveInstanceId(sourceElement);
  if (!instanceId) return;

  clearPendingNameRelease(instanceId);
  flushSync(() => {
    useActiveMediaTransitionStore.getState().activate(instanceId);
  });
}

/** Grace period after a press for the click/navigation to claim the name. */
const PRESS_RELEASE_MS = 350;

const pendingNameReleases = new Map<string, number>();

/**
 * Releases a pressed card's claim unless a navigation/click re-claims it first
 * (see `activateMediaTransitionForHref`). The timer lives at module scope so the
 * navigation path can cancel the release scheduled by the pointer handler.
 */
function schedulePendingNameRelease(instanceId: string) {
  clearPendingNameRelease(instanceId);
  const timer = window.setTimeout(() => {
    pendingNameReleases.delete(instanceId);
    useActiveMediaTransitionStore.getState().deactivate(instanceId);
  }, PRESS_RELEASE_MS);
  pendingNameReleases.set(instanceId, timer);
}

function clearPendingNameRelease(instanceId: string) {
  const timer = pendingNameReleases.get(instanceId);
  if (timer !== undefined) {
    window.clearTimeout(timer);
    pendingNameReleases.delete(instanceId);
  }
}

export type ActiveMediaTransitionState = {
  activeInstanceId: string | null;
  returningSharedName: string | null;
  pendingSharedName: string | null;
  activate: (instanceId: string) => void;
  deactivate: (instanceId: string) => void;
  prepareReturningTransition: (sharedName: string | null) => void;
  clearReturningTransition: () => void;
  preparePendingTransition: (sharedName: string | null) => void;
  clearPendingTransition: () => void;
};

export const useActiveMediaTransitionStore =
  create<ActiveMediaTransitionState>()((set) => ({
    activeInstanceId: null,
    returningSharedName: null,
    pendingSharedName: null,
    activate: (instanceId) =>
      set((state) =>
        state.activeInstanceId === instanceId
          ? state
          : { activeInstanceId: instanceId },
      ),
    deactivate: (instanceId) =>
      set((state) =>
        state.activeInstanceId === instanceId
          ? { activeInstanceId: null }
          : state,
      ),
    prepareReturningTransition: (sharedName) =>
      set({ returningSharedName: sharedName }),
    clearReturningTransition: () => set({ returningSharedName: null }),
    preparePendingTransition: (sharedName) =>
      set({ pendingSharedName: sharedName }),
    clearPendingTransition: () => set({ pendingSharedName: null }),
  }));

export type MediaViewTransitionName = {
  morphName: string | null;
  instanceId: string;
  activateForNavigation: () => void;
  activateForNavigationSync: () => void;
  deactivate: () => void;
};

/**
 * One catalog card claims the shared morph name at a time (by uuid instance id).
 * The name is applied by `CardSharedElement` through the exclusive-name
 * registry, so it can never be rendered twice.
 *
 * A press claims the name immediately so the browser can snapshot it; if no
 * in-app navigation consumes the press (modifier click, drag, cancelled
 * pointer), the claim is released after a short grace period instead of leaking
 * onto unrelated transitions.
 */
export function useMediaViewTransitionName(
  hrefOrPath: string | null | undefined,
): MediaViewTransitionName {
  const sharedName = getSharedViewTransitionName(hrefOrPath);
  const instanceId = useRef(createInstanceId()).current;
  const isActive = useActiveMediaTransitionStore(
    (state) =>
      state.activeInstanceId === instanceId ||
      (state.returningSharedName !== null &&
        sharedName !== null &&
        state.returningSharedName === sharedName),
  );
  const activateStore = useActiveMediaTransitionStore(
    (state) => state.activate,
  );
  const deactivateStore = useActiveMediaTransitionStore(
    (state) => state.deactivate,
  );

  const deactivate = useCallback(() => {
    clearPendingNameRelease(instanceId);
    deactivateStore(instanceId);
  }, [deactivateStore, instanceId]);

  useEffect(() => {
    return () => {
      clearPendingNameRelease(instanceId);
      deactivateStore(instanceId);
    };
  }, [deactivateStore, instanceId]);

  const activateForNavigation = useCallback(() => {
    if (!sharedName) return;
    clearPendingNameRelease(instanceId);
    activateStore(instanceId);
  }, [activateStore, instanceId, sharedName]);

  const activateForNavigationSync = useCallback(() => {
    if (!sharedName) return;
    clearPendingNameRelease(instanceId);
    flushSync(() => {
      activateStore(instanceId);
    });
  }, [activateStore, instanceId, sharedName]);

  useEffect(() => {
    if (!isActive) return;

    const handlePointerEnd = () => schedulePendingNameRelease(instanceId);

    window.addEventListener("pointerup", handlePointerEnd);
    window.addEventListener("pointercancel", handlePointerEnd);
    return () => {
      window.removeEventListener("pointerup", handlePointerEnd);
      window.removeEventListener("pointercancel", handlePointerEnd);
    };
  }, [instanceId, isActive]);

  return {
    morphName: sharedName && isActive ? sharedName : null,
    instanceId,
    activateForNavigation,
    activateForNavigationSync,
    deactivate,
  };
}
