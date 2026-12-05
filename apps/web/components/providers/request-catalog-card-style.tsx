import type { ReactNode } from "react";

import { CatalogCardStyleProvider } from "@/lib/catalog-card-presentation";
import type { CatalogCardStyle } from "@/lib/user/user-settings-types";

export function RequestCatalogCardStyle({
  fallback,
  locked = false,
  children,
}: {
  fallback: CatalogCardStyle;
  locked?: boolean;
  children: ReactNode;
}) {
  return (
    <CatalogCardStyleProvider initialStyle={fallback} locked={locked}>
      {children}
    </CatalogCardStyleProvider>
  );
}
