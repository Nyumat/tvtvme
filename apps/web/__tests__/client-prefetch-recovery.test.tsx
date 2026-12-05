import { act, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useMediaCardPrefetch } from "@/hooks/use-media-card-prefetch";
import { fetchSeasonDetailsForCatalog } from "@/components/tvshow/tvshow-api";
import type { CanonicalMediaCard, SeasonDetails } from "@/lib/domain/typings";
vi.mock("next/navigation", () => ({
  useRouter: () => ({ prefetch: vi.fn() }),
}));
vi.mock("@/components/tvshow/tvshow-api", () => ({
  fetchSeasonDetailsForCatalog: vi.fn(),
}));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
describe("season hover prefetch recovery", () => {
  it.each(["failure", "empty"])(
    "retries after %s and retains successful data",
    async (kind) => {
      const client = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false }));
      const fetchSeason = vi.mocked(fetchSeasonDetailsForCatalog);
      if (kind === "failure")
        fetchSeason.mockRejectedValueOnce(new Error("Temporary outage"));
      else fetchSeason.mockResolvedValueOnce(null);
      fetchSeason.mockResolvedValueOnce({
        episodes: [{ id: 1 }],
      } as SeasonDetails);
      const item = {
        id: kind === "failure" ? 998001 : 998002,
        media_type: "tv",
        name: "Fixture",
      } as CanonicalMediaCard;
      const { result, unmount } = renderHook(
        () => useMediaCardPrefetch(item, `/tvshows/${item.id}`),
        {
          wrapper: ({ children }: { children: ReactNode }) => (
            <QueryClientProvider client={client}>
              {children}
            </QueryClientProvider>
          ),
        },
      );
      await act(async () => {
        result.current.prefetch();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(fetchSeason).toHaveBeenCalledTimes(1);
      await act(async () => {
        result.current.prefetch();
        await new Promise((resolve) => setTimeout(resolve, 0));
      });
      expect(fetchSeason).toHaveBeenCalledTimes(2);
      await act(async () => {
        result.current.prefetch();
      });
      expect(fetchSeason).toHaveBeenCalledTimes(2);
      unmount();
      client.clear();
    },
  );
});
