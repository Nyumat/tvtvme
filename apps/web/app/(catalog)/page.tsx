import { CatalogRowFallback } from "@/components/catalog/catalog-suspense-fallbacks";
import { HomeBecauseYouWatchedSection } from "@/components/home/home-because-you-watched-section";
import { HomeHubPage } from "@/components/home/home-hub-page";
import { siteConfig } from "@/config/site";
import { SITE_URL } from "@/lib/constants";
import {
  DEFAULT_OG_IMAGE,
  DEFAULT_OG_IMAGE_TYPE,
  OG_IMAGE_SIZE,
} from "@/lib/seo/constants";
import type { Metadata } from "next";
import { Suspense } from "react";

export const metadata: Metadata = {
  title: "Home | tvtvme",
  description: siteConfig.description,
  openGraph: {
    type: "website",
    url: `${SITE_URL}/`,
    title: "Home | tvtvme",
    description: siteConfig.description,
    images: [
      {
        url: DEFAULT_OG_IMAGE,
        width: OG_IMAGE_SIZE.width,
        height: OG_IMAGE_SIZE.height,
        type: DEFAULT_OG_IMAGE_TYPE,
        alt: "tvtvme",
      },
    ],
  },
  twitter: {
    card: "summary_large_image",
    site: SITE_URL,
    title: "Home | tvtvme",
    description: siteConfig.description,
    images: [DEFAULT_OG_IMAGE],
  },
};

export const prefetch = "partial" as const;
export const instant = false;

export default function Home() {
  return (
    <HomeHubPage
      becauseYouWatched={
        <Suspense fallback={<CatalogRowFallback bleed />}>
          <HomeBecauseYouWatchedSection />
        </Suspense>
      }
    />
  );
}
