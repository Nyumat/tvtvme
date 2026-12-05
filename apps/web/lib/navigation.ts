import { navigation, type NavItem } from "@/config/site";

const LIVE_TV_ITEM: NavItem = {
  title: "Live TV",
  href: "/live",
};

export function getNavigationItems(liveTvEnabled: boolean): NavItem[] {
  if (!liveTvEnabled) {
    return navigation.items;
  }
  const items = [...navigation.items];
  items.splice(3, 0, LIVE_TV_ITEM);
  return items;
}

export function getFooterLinks() {
  return [
    { href: "/search", label: "Search" },
    { href: "/feedback", label: "Feedback" },
    { href: "/manifesto", label: "Manifesto" },
  ] as const;
}
