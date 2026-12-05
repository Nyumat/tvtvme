import { startTransition } from "react";
import { match } from "ts-pattern";
import * as React from "react";
import {
  NAV_BACK_TRANSITION,
  NAV_FORWARD_TRANSITION,
  NAV_LATERAL_TRANSITION,
  NAV_QUERY_TRANSITION,
} from "./navigation";
import { beginViewTransitionSettle } from "./transition-lifecycle";

export type NavigationTransitionDirection = "forward" | "back";
export type NavigationTransitionKind =
  | NavigationTransitionDirection
  | "lateral"
  | "query";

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

function transitionTypesForKind(
  kind: NavigationTransitionKind,
): readonly string[] {
  return match(kind)
    .with("back", () => NAV_BACK_TRANSITION)
    .with("lateral", () => NAV_LATERAL_TRANSITION)
    .with("query", () => NAV_QUERY_TRANSITION)
    .with("forward", () => NAV_FORWARD_TRANSITION)
    .exhaustive();
}

/** Runs a navigation update inside React transition types for ViewTransition CSS/classes. */
export function runInNavigationTransition(
  kind: NavigationTransitionKind,
  update: () => void,
) {
  const types = transitionTypesForKind(kind);

  beginViewTransitionSettle();

  startTransition(() => {
    for (const type of types) {
      addTransitionType(type);
    }
    update();
  });
}
