import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useSession } from "next-auth/react";
import { toast } from "sonner";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { suppressConsole } from "@/test/suppress-console";
import { resetGuestLedger } from "@/lib/playback/progress-ledger-facade";
import { setPlaybackProgress } from "@/lib/playback/progress-storage";

vi.mock("next-auth/react", () => ({
  useSession: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

const { WatchlistButton } = await import("@/components/watchlist/watchlist");

const mockUseSession = vi.mocked(useSession);

type ToastMock = {
  success: ReturnType<typeof vi.fn>;
  error: ReturnType<typeof vi.fn>;
};
const mockToast = toast as unknown as ToastMock;

type FetchMock = ReturnType<typeof vi.fn>;

const jsonResponse = (body: unknown, init: Partial<Response> = {}) =>
  ({
    ok: true,
    status: 200,
    json: async () => body,
    ...init,
  }) as Response;

const renderButton = (ui: ReactNode) => {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, gcTime: 0 } },
  });
  return render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>,
  );
};

const signedIn = () =>
  mockUseSession.mockReturnValue({
    data: { user: { id: "user-123" } },
    status: "authenticated",
  } as never);

const signedOut = () =>
  mockUseSession.mockReturnValue({
    data: null,
    status: "unauthenticated",
  } as never);

/** Route the shared watchlist GET through to the given items; toggles handled per-test. */
const mockWatchlistItems = (items: unknown[]) => {
  (global.fetch as FetchMock).mockImplementation(
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === "string" ? input : input.toString();
      const method = init?.method ?? "GET";
      if (url === "/api/watchlist" && method === "GET") {
        return jsonResponse({ items });
      }
      return jsonResponse({ item: { id: "new-item" } });
    },
  );
};

describe("WatchlistButton", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    global.fetch = vi.fn();
    resetGuestLedger();
  });

  afterEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
  });

  test("shows loading state initially", () => {
    signedIn();
    (global.fetch as FetchMock).mockReturnValue(
      new Promise<Response>(() => {
        /* never resolves */
      }),
    );

    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Add to Watchlist
      </WatchlistButton>,
    );

    expect(screen.getByTestId("watchlist-button-loading")).toBeInTheDocument();
    expect(
      screen.getByTestId("watchlist-button-loading-text"),
    ).toHaveTextContent("Loading...");
  });

  test("shows bookmark icon when item is not in watchlist", async () => {
    signedIn();
    mockWatchlistItems([]);

    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Add to Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-add");
    expect(button).toBeInTheDocument();
    expect(button).toHaveAttribute("data-in-watchlist", "false");
    expect(button).toHaveAttribute("data-content-id", "123");
    expect(button).toHaveAttribute("data-media-type", "movie");
  });

  test("shows bookmark check icon when item is in watchlist", async () => {
    signedIn();
    mockWatchlistItems([
      {
        id: "item-1",
        userId: "user-123",
        contentId: 123,
        mediaType: "movie",
        status: "watching",
      },
    ]);

    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Remove from Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-remove");
    expect(button).toBeInTheDocument();
    expect(button).toHaveAttribute("data-in-watchlist", "true");
  });

  test("shows error toast when user is not logged in", async () => {
    signedOut();

    const user = userEvent.setup();
    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Add to Watchlist
      </WatchlistButton>,
    );

    const button = await screen.findByTestId("watchlist-button-add");
    await user.click(button);

    expect(global.fetch).not.toHaveBeenCalled();
    expect(mockToast.error).toHaveBeenCalledWith(
      "To add items to your watchlist, you must be logged in.",
      expect.objectContaining({
        action: expect.objectContaining({ label: "Sign in" }),
      }),
    );
  });

  test("adds item to watchlist as plan to watch when no progress exists", async () => {
    signedIn();
    mockWatchlistItems([]);

    const user = userEvent.setup();
    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Add to Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-add");
    await user.click(button);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("/api/watchlist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contentId: 123,
          mediaType: "movie",
          status: "plan_to_watch",
        }),
      });
    });

    expect(mockToast.success).toHaveBeenCalledWith("Saved to Plan to Watch");
  });

  test("adds item to watchlist as watching when movie has active progress", async () => {
    signedIn();
    mockWatchlistItems([]);

    setPlaybackProgress(
      { mediaType: "movie", contentId: 456 },
      { watched: 300, duration: 3600 },
    );

    const user = userEvent.setup();
    renderButton(
      <WatchlistButton contentId={456} mediaType="movie">
        Add to Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-add");
    await user.click(button);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("/api/watchlist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contentId: 456,
          mediaType: "movie",
          status: "watching",
        }),
      });
    });

    expect(mockToast.success).toHaveBeenCalledWith("Saved to Watching");
  });

  test("adds tv show to watchlist as watching with episode badge when progress exists", async () => {
    signedIn();
    mockWatchlistItems([]);

    setPlaybackProgress(
      {
        mediaType: "tv",
        contentId: 789,
        seasonNumber: 1,
        episodeNumber: 3,
      },
      { watched: 500, duration: 1400 },
    );

    const user = userEvent.setup();
    renderButton(
      <WatchlistButton contentId={789} mediaType="tv">
        Add to Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-add");
    await user.click(button);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("/api/watchlist", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          contentId: 789,
          mediaType: "tv",
          status: "watching",
        }),
      });
    });

    expect(mockToast.success).toHaveBeenCalledWith("Saved to Watching (S1:E3)");
  });

  test("removes item from watchlist when clicked", async () => {
    const mockItem = {
      id: "item-1",
      userId: "user-123",
      contentId: 123,
      mediaType: "movie",
      status: "watching",
    };

    signedIn();
    (global.fetch as FetchMock).mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url === "/api/watchlist" && method === "GET") {
          return jsonResponse({ items: [mockItem] });
        }
        return jsonResponse({ message: "Item removed" });
      },
    );

    const user = userEvent.setup();
    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Remove from Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-remove");
    await user.click(button);

    await waitFor(() => {
      expect(global.fetch).toHaveBeenCalledWith("/api/watchlist/item-1", {
        method: "DELETE",
      });
    });

    expect(mockToast.success).toHaveBeenCalledWith("Removed from watchlist");
  });

  test("handles API errors gracefully", async () => {
    signedIn();
    (global.fetch as FetchMock).mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url === "/api/watchlist" && method === "GET") {
          return jsonResponse({ items: [] });
        }
        return jsonResponse({}, { ok: false, status: 500 });
      },
    );

    const user = userEvent.setup();
    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Add to Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-add");
    const restoreConsole = suppressConsole("error");
    await user.click(button);

    await waitFor(() => {
      expect(mockToast.error).toHaveBeenCalledWith(
        "Failed to add to watchlist",
      );
    });
    restoreConsole();
  });

  test("does not fetch when mediaType is missing", async () => {
    signedIn();
    (global.fetch as FetchMock).mockResolvedValue(jsonResponse({ items: [] }));

    renderButton(<WatchlistButton contentId={123} />);

    await screen.findByTestId("watchlist-button-add");
    expect(global.fetch).not.toHaveBeenCalled();
  });

  test("prevents multiple clicks while loading", async () => {
    signedIn();

    let added = false;
    let resolvePost: (value: unknown) => void;
    const postPromise = new Promise((resolve) => {
      resolvePost = resolve;
    });

    (global.fetch as FetchMock).mockImplementation(
      async (input: RequestInfo | URL, init?: RequestInit) => {
        const url = typeof input === "string" ? input : input.toString();
        const method = init?.method ?? "GET";
        if (url === "/api/watchlist" && method === "GET") {
          return jsonResponse({
            items: added
              ? [
                  {
                    id: "new-item",
                    userId: "user-123",
                    contentId: 123,
                    mediaType: "movie",
                    status: "watching",
                  },
                ]
              : [],
          });
        }
        await postPromise;
        added = true;
        return jsonResponse({ item: { id: "new-item" } });
      },
    );

    const user = userEvent.setup();
    renderButton(
      <WatchlistButton contentId={123} mediaType="movie">
        Add to Watchlist
      </WatchlistButton>,
    );

    await waitFor(() => {
      expect(
        screen.queryByTestId("watchlist-button-loading"),
      ).not.toBeInTheDocument();
    });

    const button = screen.getByTestId("watchlist-button-add");
    await user.click(button);

    await waitFor(() => {
      expect(button).toBeDisabled();
    });

    const postCalls = () =>
      (global.fetch as FetchMock).mock.calls.filter(
        ([input, init]) =>
          (typeof input === "string" ? input : String(input)) ===
            "/api/watchlist" && init?.method === "POST",
      ).length;

    expect(postCalls()).toBe(1);

    await user.click(button);
    await user.click(button);

    expect(postCalls()).toBe(1);

    resolvePost!(jsonResponse({ item: { id: "new-item" } }));

    await waitFor(() => {
      const updatedButton = screen.getByTestId("watchlist-button-remove");
      expect(updatedButton).not.toBeDisabled();
    });
  });
});
