import { liveTvNavItem, navigation, type NavItem } from "@/config/site";

const MANIFESTO_ITEM: NavItem = {
  title: "Manifesto",
  href: "/manifesto",
};

export function getNavigationItems(liveTvEnabled: boolean): NavItem[] {
  const items = [...navigation.items];
  if (liveTvEnabled) {
    items.push(liveTvNavItem);
  }
  items.push(MANIFESTO_ITEM);
  return items;
}

export function getFooterLinks(liveTvEnabled = false) {
  return [
    { href: "/search", label: "Search" },
    { href: "/feedback", label: "Feedback" },
    ...(liveTvEnabled ? [{ href: "/live", label: "Live TV" }] : []),
    { href: "/manifesto", label: "Manifesto" },
  ] as const;
}
