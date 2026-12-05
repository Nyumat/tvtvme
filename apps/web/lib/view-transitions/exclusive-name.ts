"use client";

import { useCallback, useRef } from "react";

/**
 * A `view-transition-name` may only exist on one element in the document at a
 * time. Duplicates make the browser abort the whole transition, so ownership is
 * arbitrated here instead of trusting every call site to stay unique.
 *
 * The name is applied from a ref callback, which React invokes synchronously
 * during the commit that attaches the element — before the browser captures the
 * "new" View Transition snapshot. Doing this from a layout effect + store
 * re-render would land one render too late, so newly-mounted incoming elements
 * (the detail hero on a forward nav, the catalog card on a back nav) would have
 * no morph partner at snapshot time.
 */
type Registration = {
  ownerId: string;
  node: HTMLElement;
  className: string;
};

const registrations = new Map<string, Registration>();

let instanceCounter = 0;

function createOwnerId() {
  instanceCounter += 1;
  return `vt-owner-${instanceCounter}`;
}

function applyName(name: string, node: HTMLElement, className: string) {
  node.style.setProperty("view-transition-name", name);
  if (className) {
    node.style.setProperty("view-transition-class", className);
  }
  node.setAttribute("data-view-transition-name", name);
}

function clearName(node: HTMLElement) {
  node.style.removeProperty("view-transition-name");
  node.style.removeProperty("view-transition-class");
  node.removeAttribute("data-view-transition-name");
}

/**
 * Returns a ref callback that claims exclusive ownership of `name` for the
 * lifetime of the attached element. The last element to attach wins and any
 * previous owner has its name cleared in the same commit, so two elements can
 * never render the same `view-transition-name`.
 */
export function useExclusiveViewTransitionName(
  name: string | null | undefined,
  className = "media-zoom",
) {
  const ownerIdRef = useRef<string | null>(null);
  ownerIdRef.current ??= createOwnerId();
  const ownerId = ownerIdRef.current;

  return useCallback(
    (node: HTMLElement | null) => {
      if (!name) return;

      const current = registrations.get(name);

      if (!node) {
        if (current?.ownerId === ownerId) {
          clearName(current.node);
          registrations.delete(name);
        }
        return;
      }

      if (current?.node === node) {
        applyName(name, node, className);
        registrations.set(name, { ownerId, node, className });
        return;
      }

      if (current) {
        clearName(current.node);
      }
      applyName(name, node, className);
      registrations.set(name, { ownerId, node, className });
    },
    [className, name, ownerId],
  );
}
