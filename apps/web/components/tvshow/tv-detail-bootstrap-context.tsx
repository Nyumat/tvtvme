"use client";

import type { SeasonDetails, TvShowDetails } from "@/lib/domain/typings";
import type { TvDetailCatalog } from "@/lib/tv-detail-catalog";
import { createContext, useContext, type ReactNode } from "react";

type TvDetailBootstrapValue = {
  tvId: string;
  catalog: TvDetailCatalog;
  details: TvShowDetails;
  initialSeasonDetails: Record<number, SeasonDetails>;
};

const TvDetailBootstrapContext = createContext<TvDetailBootstrapValue | null>(
  null,
);

type TvDetailBootstrapProviderProps = Omit<
  TvDetailBootstrapValue,
  "initialSeasonDetails"
> & {
  initialSeasonDetails?: Record<number, SeasonDetails>;
  children: ReactNode;
};

export const TvDetailBootstrapProvider = ({
  tvId,
  catalog,
  details,
  initialSeasonDetails = {},
  children,
}: TvDetailBootstrapProviderProps) => (
  <TvDetailBootstrapContext.Provider
    value={{ tvId, catalog, details, initialSeasonDetails }}
  >
    {children}
  </TvDetailBootstrapContext.Provider>
);

export const useTvDetailBootstrap = (): TvDetailBootstrapValue => {
  const value = useContext(TvDetailBootstrapContext);
  if (!value) {
    throw new Error(
      "useTvDetailBootstrap must be used within TvDetailBootstrapProvider",
    );
  }
  return value;
};

/** Episodes arrive independently of the hero, without placeholder tiles. */
export const TvEpisodesPanelSkeleton = () => null;
