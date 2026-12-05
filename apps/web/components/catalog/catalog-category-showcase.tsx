"use client";

import { CatalogRowFallback } from "@/components/catalog/catalog-suspense-fallbacks";
import {
  MoviesSeriesTabs,
  type CatalogMediaKind,
  type CatalogShowcaseRow,
} from "@/components/catalog/catalog-genre-rail";
import {
  RecommendationSeed,
  TrendCarousel,
} from "@/components/trend/trend-client";
import {
  TabViewTransition,
  tabIndicatorTransitionName,
} from "@/components/view-transitions/tab-view-transition";
import { matchShowcaseRowId } from "@/lib/catalog-showcase-select";
import { CatalogHubRowToolbar } from "@/components/catalog/catalog-hub-row";
import { runTabViewTransition } from "@/lib/view-transitions/tab-transition";
import type { MovieWithMediaType, TvShowWithMediaType } from "@/tmdb/models";
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";

type CatalogShowcaseCatalog = "movies" | "tv" | "anime";
type CatalogShowcaseApiKey = "movies" | "tv" | "anime-series" | "anime-movie";

type RowsByKind = {
  movie: CatalogShowcaseRow[] | null;
  tv: CatalogShowcaseRow[] | null;
};

type CatalogShowcaseResponse = {
  rows?: CatalogShowcaseRow[];
};

const kindForCatalog = (catalog: CatalogShowcaseCatalog): CatalogMediaKind =>
  catalog === "movies" ? "movie" : "tv";

const apiKeyForKind = (
  catalog: CatalogShowcaseCatalog,
  kind: CatalogMediaKind,
): CatalogShowcaseApiKey => {
  if (catalog === "anime") {
    return kind === "movie" ? "anime-movie" : "anime-series";
  }
  return kind === "movie" ? "movies" : "tv";
};

const fetchShowcaseRows = async (
  pageKey: CatalogShowcaseApiKey,
  excludeIdsKey: string,
  genre?: string,
): Promise<CatalogShowcaseRow[]> => {
  const params = new URLSearchParams({ pageKey });
  if (excludeIdsKey) {
    params.set("excludeIds", excludeIdsKey);
  }
  if (genre) {
    params.set("genre", genre);
  }

  const response = await fetch(`/api/catalog/showcase?${params}`, {
    headers: { Accept: "application/json" },
  });
  if (!response.ok) {
    throw new Error("Unable to load catalog showcase");
  }

  const payload = (await response.json()) as CatalogShowcaseResponse;
  if (!Array.isArray(payload.rows) || payload.rows.length === 0) {
    throw new Error("Invalid catalog showcase response");
  }
  return payload.rows;
};

/**
 * Merge a freshly fetched payload into already-loaded rows. The API only
 * populates the requested genre's items, so keep any items we loaded earlier to
 * make switching back to a genre instant.
 */
const mergeRows = (
  existing: CatalogShowcaseRow[] | null,
  incoming: CatalogShowcaseRow[],
): CatalogShowcaseRow[] =>
  incoming.map((row) => {
    if (row.items.length > 0) return row;
    const previous = existing?.find((entry) => entry.rowId === row.rowId);
    return previous && previous.items.length > 0
      ? { ...row, items: previous.items }
      : row;
  });

export const CatalogCategoryShowcase = ({
  pageKey,
  excludeIds = [],
  initialRowsByKind,
}: {
  pageKey: CatalogShowcaseCatalog;
  excludeIds?: number[];
  initialRowsByKind?: RowsByKind;
}) => {
  const excludeIdsKey = useMemo(
    () => excludeIds.filter((id) => Number.isInteger(id) && id > 0).join(","),
    [excludeIds],
  );
  const initialKind = useMemo(() => kindForCatalog(pageKey), [pageKey]);
  // Lives above the keyed carousel so the underline keeps its shared name even
  // though `MoviesSeriesTabs` remounts when the kind/row changes.
  const tabsId = useId();
  const tabsTransitionName = tabIndicatorTransitionName(tabsId);

  const initialRows = initialRowsByKind?.[initialKind] ?? null;
  const [displayed, setDisplayed] = useState(() => ({
    kind: initialKind,
    rows: initialRows,
    rowId:
      initialRows?.find((row) => row.items.length > 0)?.rowId ??
      initialRows?.[0]?.rowId ??
      "",
  }));
  const [pendingKind, setPendingKind] = useState<CatalogMediaKind | null>(null);
  const [failed, setFailed] = useState(false);
  const cacheRef = useRef<RowsByKind>(
    initialRowsByKind ?? { movie: null, tv: null },
  );
  const inFlightRef = useRef(new Map<string, Promise<CatalogShowcaseRow[]>>());
  const mountedRef = useRef(false);
  const selectionRef = useRef(0);
  const intentRef = useRef({
    kind: initialKind,
    title: undefined as string | undefined,
  });

  const loadRows = useCallback(
    (kind: CatalogMediaKind, genre?: string) => {
      const key = `${kind}:${genre ?? ""}`;
      const pending = inFlightRef.current.get(key);
      if (pending) return pending;
      const request = fetchShowcaseRows(
        apiKeyForKind(pageKey, kind),
        excludeIdsKey,
        genre,
      )
        .then((rows) => {
          const merged = mergeRows(cacheRef.current[kind], rows);
          cacheRef.current[kind] = merged;
          return merged;
        })
        .finally(() => {
          inFlightRef.current.delete(key);
        });
      inFlightRef.current.set(key, request);
      return request;
    },
    [excludeIdsKey, pageKey],
  );

  const selectContent = useCallback(
    async (kind: CatalogMediaKind, title?: string) => {
      const selection = ++selectionRef.current;
      intentRef.current = { kind, title };
      setPendingKind(kind);
      setFailed(false);
      try {
        const cached = cacheRef.current[kind];
        let rows = cached?.length ? cached : await loadRows(kind);
        const rowId = matchShowcaseRowId(rows, title);
        let row = rows.find((entry) => entry.rowId === rowId);
        if (row && row.items.length === 0) {
          rows = await loadRows(kind, row.title);
          row = rows.find((entry) => entry.rowId === rowId);
        }
        if (!mountedRef.current || selection !== selectionRef.current) return;
        if (!row || row.items.length === 0)
          throw new Error("No items available for this selection");
        const nextDisplayed = { kind, rows, rowId: row.rowId };
        // Reveal the ready cards and move the underline in the same transition.
        runTabViewTransition(() => {
          if (!mountedRef.current || selection !== selectionRef.current) return;
          setDisplayed((current) =>
            selection === selectionRef.current ? nextDisplayed : current,
          );
          setPendingKind((current) =>
            selection === selectionRef.current ? null : current,
          );
        });
      } catch {
        if (!mountedRef.current || selection !== selectionRef.current) return;
        setPendingKind(null);
        setFailed(true);
      }
    },
    [loadRows],
  );

  useEffect(() => {
    mountedRef.current = true;
    if (!cacheRef.current[initialKind]?.some((row) => row.items.length > 0)) {
      void selectContent(initialKind);
    }
    return () => {
      mountedRef.current = false;
      selectionRef.current += 1;
    };
  }, [initialKind, selectContent]);

  const selectedRow = displayed.rows?.find(
    (row) => row.rowId === displayed.rowId,
  );
  const handleMediaKindChange = (kind: CatalogMediaKind) => {
    if (kind === displayed.kind) {
      selectionRef.current += 1;
      setPendingKind(null);
      setFailed(false);
      return;
    }
    void selectContent(kind, selectedRow?.title);
  };

  if (!selectedRow || !displayed.rows || selectedRow.items.length === 0) {
    return failed ? (
      <div className="index-bleed index-rail-padding" role="status">
        <button type="button" onClick={() => void selectContent(initialKind)}>
          Couldn’t load categories. Retry
        </button>
      </div>
    ) : (
      <CatalogRowFallback bleed />
    );
  }

  const carouselType = pageKey === "anime" ? "tv" : displayed.kind;
  const items =
    carouselType === "movie"
      ? (selectedRow.items as MovieWithMediaType[])
      : (selectedRow.items as TvShowWithMediaType[]);

  return (
    <section
      className="index-bleed"
      aria-label="Browse by genre"
      aria-busy={pendingKind !== null}
    >
      <CatalogHubRowToolbar
        bleed
        toolbar
        heading={
          <RecommendationSeed
            title={selectedRow.title}
            large
            options={displayed.rows.map((row) => ({
              value: row.rowId,
              title: row.title,
            }))}
            selectedValue={selectedRow.rowId}
            onValueChange={(rowId) => {
              const row = displayed.rows?.find(
                (entry) => entry.rowId === rowId,
              );
              if (row) void selectContent(displayed.kind, row.title);
            }}
          />
        }
        trailing={
          <div className="flex items-center gap-3">
            {pendingKind !== null ? (
              <span role="status" className="sr-only">
                Loading…
              </span>
            ) : null}
            <MoviesSeriesTabs
              value={displayed.kind}
              onChange={handleMediaKindChange}
              transitionName={tabsTransitionName}
              pendingValue={pendingKind}
            />
          </div>
        }
      />
      <TabViewTransition activeKey={`${displayed.kind}-${selectedRow.rowId}`}>
        <TrendCarousel
          type={carouselType}
          title={selectedRow.title}
          items={items}
          compact
          showToolbar={false}
          railPadding
        />
      </TabViewTransition>
      {failed ? (
        <div
          role="status"
          className="index-rail-padding mt-2 text-sm text-muted-foreground"
        >
          Couldn’t load that selection.{" "}
          <button
            type="button"
            className="underline"
            onClick={() => {
              const { kind, title } = intentRef.current;
              void selectContent(kind, title);
            }}
          >
            Retry
          </button>
        </div>
      ) : null}
    </section>
  );
};
