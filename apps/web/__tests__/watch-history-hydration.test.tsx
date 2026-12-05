import { act, renderHook, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useWatchHistory } from "@/hooks/use-watch-history";
import {
  beginSignedInLedgerHydration,
  clearSignedInLedger,
  resetGuestLedger,
  setSignedInLedger,
} from "@/lib/playback/progress-ledger-facade";
import { setPlaybackProgress } from "@/lib/playback/progress-storage";

const auth = vi.hoisted(() => ({ userId: "user-a" as string | null }));
vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: auth.userId ? { user: { id: auth.userId } } : null,
    status: auth.userId ? "authenticated" : "unauthenticated",
  }),
}));
vi.mock("@/lib/playback/enrich-recently-watched-client", () => ({
  clientRecentlyWatchedEnrichmentFetchers: {
    fetchMovie: async () => ({ title: "Saved Movie" }),
    fetchTv: async () => ({ detail: { name: "Saved Show" }, catalog: null }),
    isAnimeTvDetail: () => false,
  },
}));

const tvProgress = {
  mediaType: "tv" as const,
  contentId: 1399,
  seasonNumber: 2,
  episodeNumber: 4,
  watched: 1200,
  duration: 3600,
  updatedAt: 100,
  storageKey: "tv:1399:2:4",
};

describe("History ledger hydration", () => {
  let client: QueryClient;
  beforeEach(() => {
    clearSignedInLedger();
    resetGuestLedger();
    auth.userId = "user-a";
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true, json: async () => ({ items: [] }) })),
    );
    client = new QueryClient({
      defaultOptions: { queries: { retry: false, gcTime: Infinity } },
    });
  });
  afterEach(() => {
    client.clear();
    vi.unstubAllGlobals();
  });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );

  it("updates mounted History when server progress arrives and opens its saved episode", async () => {
    beginSignedInLedgerHydration("user-a");
    const hook = renderHook(() => useWatchHistory(), { wrapper });
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
    expect(hook.result.current.items).toEqual([]);
    act(() => setSignedInLedger([tvProgress]));
    await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
    expect(hook.result.current.items[0]).toMatchObject({
      title: "Saved Show",
      seasonNumber: 2,
      episodeNumber: 4,
      href: "/tvshows/1399?season=2&episode=4",
      progressRatio: 1 / 3,
    });
    hook.unmount();
  });

  it("hides the prior ledger immediately on account switch and sign-out", async () => {
    beginSignedInLedgerHydration("user-a");
    setSignedInLedger([tvProgress]);
    const hook = renderHook(() => useWatchHistory(), { wrapper });
    await waitFor(() => expect(hook.result.current.items).toHaveLength(1));
    auth.userId = "user-b";
    hook.rerender();
    expect(hook.result.current.items).toEqual([]);
    expect(hook.result.current.isLoading).toBe(true);
    act(() => {
      beginSignedInLedgerHydration("user-b");
      setSignedInLedger([]);
    });
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
    expect(hook.result.current.items).toEqual([]);
    auth.userId = null;
    hook.rerender();
    expect(hook.result.current.items).toEqual([]);
    act(() => clearSignedInLedger());
    await waitFor(() => expect(hook.result.current.isLoading).toBe(false));
    expect(hook.result.current.items).toEqual([]);
    hook.unmount();
  });

  it("does not show guest progress while a signed-in account is awaiting hydration", () => {
    setPlaybackProgress(
      { mediaType: "movie", contentId: 550 },
      { watched: 1200, duration: 7200 },
    );
    const hook = renderHook(() => useWatchHistory(), { wrapper });
    expect(hook.result.current.items).toEqual([]);
    expect(hook.result.current.isLoading).toBe(true);
    hook.unmount();
  });
});
