import { act, render, renderHook } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StorageHydrationProvider } from "@/components/providers/storage-hydration-provider";
import { postWatchProgressIfSignedIn } from "@/lib/watchlist/post-watch-progress";
import { setClientSession } from "@/lib/auth/client-session";
import { notifyPlaybackProgressSynced } from "@/lib/playback/progress-change-events";
import { queryKeys } from "@/lib/query-keys";
import { usePlaybackProgress } from "@/hooks/use-playback-progress";

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: "user-a" } },
    status: "authenticated",
  }),
  getSession: vi.fn(async () => null),
}));
vi.mock("@/lib/playback/hydrate-playback-ledger", () => ({
  hydrateSignedInPlaybackLedger: vi.fn(async () => undefined),
}));
vi.mock("@/lib/personalization/personalized-home-client", () => ({
  prewarmPersonalizedHome: vi.fn(),
}));

describe("server progress sync refresh", () => {
  beforeEach(() => {
    setClientSession({ user: { id: "user-a" }, expires: "2099-01-01" });
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => ({ ok: true })),
    );
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("invalidates personalized home and History after a successful timestamp save", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const mounted = render(
      <QueryClientProvider client={client}>
        <StorageHydrationProvider />
      </QueryClientProvider>,
    );
    await act(async () =>
      postWatchProgressIfSignedIn({
        mediaType: "movie",
        contentId: 550,
        watchedSeconds: 1200,
        durationSeconds: 7200,
      }),
    );
    expect(invalidate).toHaveBeenCalledWith({
      queryKey: queryKeys.watchlist(),
    });
    invalidate.mockClear();
    act(() => notifyPlaybackProgressSynced("other-user"));
    expect(invalidate).not.toHaveBeenCalled();
    mounted.unmount();
    client.clear();
  });

  it("does not publish failed saves as successful", async () => {
    const client = new QueryClient();
    const invalidate = vi.spyOn(client, "invalidateQueries");
    const mounted = render(
      <QueryClientProvider client={client}>
        <StorageHydrationProvider />
      </QueryClientProvider>,
    );
    vi.mocked(fetch).mockResolvedValueOnce({ ok: false } as Response);
    await expect(
      postWatchProgressIfSignedIn({ mediaType: "movie", contentId: 550 }),
    ).rejects.toThrow("Failed to save watch progress");
    expect(invalidate).not.toHaveBeenCalled();
    mounted.unmount();
    client.clear();
  });

  it("periodically syncs native movie timestamps as well as TV progress", async () => {
    const key = { mediaType: "movie" as const, contentId: 550 };
    const hook = renderHook(() => usePlaybackProgress(key));
    await act(async () => hook.result.current.persist(1200, 7200));
    expect(fetch).toHaveBeenCalledWith(
      "/api/watchlist/progress",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          contentId: 550,
          mediaType: "movie",
          watchedSeconds: 1200,
          durationSeconds: 7200,
        }),
      }),
    );
    hook.unmount();
  });
});
