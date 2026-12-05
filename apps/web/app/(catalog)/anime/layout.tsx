import { dynamicCatalogPrefetch as prefetch } from "@/lib/route-segment-config";
import type { ReactNode } from "react";

export { prefetch };

export default function AnimeLayout({ children }: { children: ReactNode }) {
  return children;
}
