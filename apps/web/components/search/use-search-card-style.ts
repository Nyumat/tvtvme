"use client";

import useMedia from "@/hooks/useMedia";
import {
  useCatalogCardStyle,
  type CatalogCardStyle,
} from "@/lib/catalog-card-presentation";

/** Keep phone/tablet search readable without changing the saved catalog preference. */
export function useSearchCardStyle(): CatalogCardStyle {
  const savedStyle = useCatalogCardStyle();
  const isMobile = useMedia("(max-width: 768px)", false);
  return isMobile ? "backdrop" : savedStyle;
}
