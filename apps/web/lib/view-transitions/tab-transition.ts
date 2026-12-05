import { startTransition, ViewTransition } from "react";
import * as React from "react";

import {
  prefersReducedViewMotion,
  supportsNativeViewTransitions,
} from "./capabilities";
import { TAB_FORWARD_TRANSITION } from "./navigation";

function addTransitionType(type: string) {
  const reactWithTransitionTypes = React as typeof React & {
    addTransitionType?: (value: string) => void;
    unstable_addTransitionType?: (value: string) => void;
  };

  if (
    typeof reactWithTransitionTypes.unstable_addTransitionType === "function"
  ) {
    reactWithTransitionTypes.unstable_addTransitionType(type);
    return;
  }

  if (typeof reactWithTransitionTypes.addTransitionType === "function") {
    reactWithTransitionTypes.addTransitionType(type);
  }
}

/** Runs an in-page tab/content swap with View Transition API when supported. */
export function runTabViewTransition(update: () => void) {
  if (
    typeof document === "undefined" ||
    !supportsNativeViewTransitions() ||
    prefersReducedViewMotion()
  ) {
    update();
    return;
  }

  startTransition(() => {
    for (const type of TAB_FORWARD_TRANSITION) {
      addTransitionType(type);
    }
    update();
  });
}

export { ViewTransition as TabViewTransitionPrimitive };
