import type { ExoticComponent, ReactNode } from "react";

type ViewTransitionClassMap = Record<
  "default" | (string & {}),
  "none" | "auto" | (string & {})
>;

declare module "react" {
  interface ViewTransitionProps {
    children?: ReactNode;
    default?: ViewTransitionClassMap | ViewTransitionClassMap[string];
    enter?: ViewTransitionClassMap | ViewTransitionClassMap[string];
    exit?: ViewTransitionClassMap | ViewTransitionClassMap[string];
    name?: "auto" | (string & {});
    share?: ViewTransitionClassMap | ViewTransitionClassMap[string];
    update?: ViewTransitionClassMap | ViewTransitionClassMap[string];
  }

  export const ViewTransition: ExoticComponent<ViewTransitionProps>;
}
