export type ScrapeLoadingTip =
  | string
  | { type: "link"; text: string; href: string };

export const SCRAPE_LOADING_TIPS: readonly ScrapeLoadingTip[] = [
  "Proxies may take 10-15 seconds to load.\nBe patient.",
  {
    type: "link",
    text: "Click here to unlock early access to new features.",
    href: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
  },
  'You can switch to no-ads mode ("Proxy" option) in the settings page.',
  "We automatically store your watch progress.",
  "Anime is more unstable than traditional media. Bear with us.",
  "Want a watchlist? Make an account!",
  "If playback buffers, is low quality, or stops, just try another source. We retain your progress.",
  'We strongly recommend using the "Direct" source option. 😉',
];

export const SCRAPE_LOADING_TIP_INTERVAL_MS = 4_500;
