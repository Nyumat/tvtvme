import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  PLAYBACK_PROGRESS_STORAGE_KEY,
  type ListedPlaybackProgress,
} from "@/lib/playback/progress-storage";
import { hydrateSignedInPlaybackLedger } from "@/lib/playback/hydrate-playback-ledger";
import {
  clearSignedInLedger,
  readLedgerMap,
  resetGuestLedger,
} from "@/lib/playback/progress-ledger-facade";
import { setPlaybackProgress } from "@/lib/playback/progress-storage";
import { legacyStorageKey } from "@/lib/storage/legacy-key";

const responseWithEntries = (entries: ListedPlaybackProgress[]): Response =>
  ({ ok: true, json: async () => ({ entries }) }) as Response;

const movieProgress = (
  contentId: number,
  watched = 1200,
): ListedPlaybackProgress => ({
  mediaType: "movie",
  contentId,
  storageKey: `movie:${contentId}::`,
  watched,
  duration: 7200,
  updatedAt: 100,
});

const deferredResponse = () => {
  let resolve!: (value: Response) => void;
  const promise = new Promise<Response>((done) => {
    resolve = done;
  });
  return { promise, resolve };
};

describe("hydrateSignedInPlaybackLedger", () => {
  beforeEach(() => {
    resetGuestLedger();
    clearSignedInLedger();
    window.localStorage.clear();
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("migrates legacy local progress through the playback progress api", async () => {
    window.localStorage.setItem(
      PLAYBACK_PROGRESS_STORAGE_KEY,
      JSON.stringify({
        "movie:550::": {
          watched: 1200,
          duration: 7200,
          updatedAt: 1_700_000_000_000,
        },
      }),
    );

    const serverEntries: ListedPlaybackProgress[] = [
      {
        mediaType: "movie",
        contentId: 550,
        watched: 1200,
        duration: 7200,
        updatedAt: 1_700_000_000_000,
        storageKey: "movie:550::",
      },
    ];

    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ entries: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ entries: serverEntries }),
      } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ entries: serverEntries }),
      } as Response);

    await hydrateSignedInPlaybackLedger("user-1");

    expect(fetchMock).toHaveBeenNthCalledWith(
      2,
      "/api/playback/progress",
      expect.objectContaining({
        method: "POST",
        body: JSON.stringify({
          entries: [
            {
              mediaType: "movie",
              contentId: 550,
              watchedSeconds: 1200,
              durationSeconds: 7200,
              updatedAt: 1_700_000_000_000,
            },
          ],
        }),
      }),
    );

    expect(
      window.localStorage.getItem("tvtvme:playback-ledger-migrated:user-1"),
    ).toBe("true");
    expect(
      window.localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY),
    ).toBeNull();
    expect(readLedgerMap()["movie:550::"]?.watched).toBe(1200);
  });

  it("does not mark migration complete when bulk save fails", async () => {
    const legacyProgressKey = legacyStorageKey(PLAYBACK_PROGRESS_STORAGE_KEY);
    const payload = JSON.stringify({
      "movie:551::": {
        watched: 300,
        duration: 3600,
        updatedAt: 1_700_000_000_001,
      },
    });
    window.localStorage.setItem(legacyProgressKey!, payload);

    const fetchMock = vi.mocked(fetch);
    fetchMock
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ entries: [] }),
      } as Response)
      .mockResolvedValueOnce({
        ok: false,
        json: async () => ({ error: "failed" }),
      } as Response);

    await hydrateSignedInPlaybackLedger("user-2");

    expect(
      window.localStorage.getItem("tvtvme:playback-ledger-migrated:user-2"),
    ).toBeNull();
    expect(window.localStorage.getItem(legacyProgressKey!)).toBeNull();
    expect(window.localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY)).toBe(
      payload,
    );
  });

  it("copies a legacy migration marker to the tvtvme key and removes it", async () => {
    const marker = "tvtvme:playback-ledger-migrated:user-1";
    const legacyMarker = legacyStorageKey(marker);
    window.localStorage.setItem(legacyMarker!, "true");
    vi.mocked(fetch).mockResolvedValueOnce(
      responseWithEntries([movieProgress(550)]),
    );

    await hydrateSignedInPlaybackLedger("user-1");

    expect(window.localStorage.getItem(marker)).toBe("true");
    expect(window.localStorage.getItem(legacyMarker!)).toBeNull();
    expect(readLedgerMap()["movie:550::"]?.watched).toBe(1200);
  });

  it("isolates the new account immediately and ignores an old account's late response", async () => {
    setPlaybackProgress(
      { mediaType: "movie", contentId: 99 },
      { watched: 100, duration: 1000 },
    );
    const old = deferredResponse();
    const current = deferredResponse();
    vi.mocked(fetch)
      .mockReturnValueOnce(old.promise)
      .mockReturnValueOnce(current.promise);
    const oldHydration = hydrateSignedInPlaybackLedger("user-old");
    expect(readLedgerMap()).toEqual({});
    const currentHydration = hydrateSignedInPlaybackLedger("user-current");
    current.resolve(responseWithEntries([movieProgress(2)]));
    await currentHydration;
    old.resolve(responseWithEntries([movieProgress(1)]));
    await oldHydration;
    expect(Object.keys(readLedgerMap())).toEqual(["movie:2::"]);
  });

  it("ignores late hydration after sign-out", async () => {
    const pending = deferredResponse();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    const hydration = hydrateSignedInPlaybackLedger("user-old");
    clearSignedInLedger();
    pending.resolve(responseWithEntries([movieProgress(1)]));
    await hydration;
    expect(readLedgerMap()).toEqual({});
  });

  it("preserves a local tick saved while the server request was pending", async () => {
    const pending = deferredResponse();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    const hydration = hydrateSignedInPlaybackLedger("user-current");
    setPlaybackProgress(
      { mediaType: "movie", contentId: 550 },
      { watched: 1800, duration: 7200 },
    );
    pending.resolve(responseWithEntries([movieProgress(550, 1200)]));
    await hydration;
    expect(readLedgerMap()["movie:550::"]?.watched).toBe(1800);
  });

  it("ignores an aborted response even when the transport still resolves", async () => {
    const pending = deferredResponse();
    const controller = new AbortController();
    vi.mocked(fetch).mockReturnValueOnce(pending.promise);
    const hydration = hydrateSignedInPlaybackLedger(
      "user-current",
      controller.signal,
    );
    controller.abort();
    pending.resolve(responseWithEntries([movieProgress(550)]));
    await hydration;
    expect(readLedgerMap()).toEqual({});
  });

  it("does not migrate an old account's legacy entries after its GET resolves late", async () => {
    window.localStorage.setItem(
      PLAYBACK_PROGRESS_STORAGE_KEY,
      JSON.stringify({
        "movie:550::": { watched: 1000, duration: 7200, updatedAt: 100 },
      }),
    );
    const old = deferredResponse();
    vi.mocked(fetch)
      .mockReturnValueOnce(old.promise)
      .mockResolvedValueOnce(responseWithEntries([movieProgress(2)]));
    const oldHydration = hydrateSignedInPlaybackLedger("user-old");
    await hydrateSignedInPlaybackLedger("user-current");
    old.resolve(responseWithEntries([]));
    await oldHydration;
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(
      window.localStorage.getItem(PLAYBACK_PROGRESS_STORAGE_KEY),
    ).not.toBeNull();
  });

  it("loads server progress when browser storage is unavailable", async () => {
    vi.mocked(fetch).mockResolvedValueOnce(
      responseWithEntries([movieProgress(550)]),
    );
    const readStorage = vi
      .spyOn(Storage.prototype, "getItem")
      .mockImplementation(() => {
        throw new DOMException("blocked", "SecurityError");
      });
    try {
      await hydrateSignedInPlaybackLedger("user-current");
      expect(readLedgerMap()["movie:550::"]?.watched).toBe(1200);
    } finally {
      readStorage.mockRestore();
    }
  });
});
