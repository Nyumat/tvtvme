export const NAV_FORWARD_TRANSITION = ["nav-forward"] as const;
export const NAV_BACK_TRANSITION = ["nav-back"] as const;
export const NAV_LATERAL_TRANSITION = ["nav-lateral"] as const;
export const NAV_QUERY_TRANSITION = ["nav-query"] as const;
export const TAB_FORWARD_TRANSITION = ["tab-forward"] as const;

export type ViewTransitionNavigationOptions = {
  transitionTypes?: readonly string[];
};
