import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  trustedVidsrcProgressEntries,
  useVidsrcProgress,
} from "@/hooks/use-vidsrc-progress";
import {
  normalizeVidsrcProgressPayload,
  persistVidsrcProgressPayload,
} from "@/lib/playback/vidsrc-progress-storage";
import {
  beginSignedInLedgerHydration,
  clearSignedInLedger,
  GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
  resetGuestLedger,
} from "@/lib/playback/progress-ledger-facade";
import {
  getPlaybackProgress,
  listPlaybackProgress,
} from "@/lib/playback/progress-storage";
import { postWatchProgressIfSignedIn } from "@/lib/watchlist/post-watch-progress";

vi.mock("next-auth/react", () => ({
  useSession: () => ({
    data: { user: { id: "user-a" } },
    status: "authenticated",
  }),
}));
vi.mock("@/lib/watchlist/post-watch-progress", () => ({
  postWatchProgressIfSignedIn: vi.fn(async () => undefined),
}));

const entry = {
  id: "1399",
  type: "tv",
  last_season_watched: "2",
  last_episode_watched: "4",
  progress: { watched: 1200, duration: 3600 },
};
const key = {
  mediaType: "tv" as const,
  contentId: 1399,
  seasonNumber: 2,
  episodeNumber: 4,
};

function createFrame(src = "https://vidsrc.wtf/1/tv/1399/2/4") {
  const host = document.createElement("div");
  host.setAttribute("data-hero-playback", "");
  const frame = document.createElement("iframe");
  frame.src = src;
  host.append(frame);
  document.body.append(host);
  return frame;
}

function message(
  frame: HTMLIFrameElement,
  data: unknown = entry,
  origin = "https://vidsrc.wtf",
) {
  return new MessageEvent("message", {
    origin,
    source: frame.contentWindow,
    data: { type: "MEDIA_DATA", data },
  });
}

describe("trusted iframe progress", () => {
  beforeEach(() => {
    clearSignedInLedger();
    resetGuestLedger();
    vi.clearAllMocks();
  });
  afterEach(() => {
    document
      .querySelectorAll("[data-hero-playback]")
      .forEach((host) => host.remove());
  });

  it("saves finite episode timestamps and resume coordinates through the normalized guest ledger", () => {
    persistVidsrcProgressPayload(entry);
    expect(getPlaybackProgress(key)).toMatchObject({
      watched: 1200,
      duration: 3600,
    });
    expect(
      JSON.parse(
        window.localStorage.getItem(GUEST_PLAYBACK_LEDGER_STORAGE_KEY)!,
      ),
    ).toMatchObject({
      lastTvEpisodes: { "1399": { seasonNumber: 2, episodeNumber: 4 } },
    });
  });

  it("keeps signed-in iframe progress out of guest storage", () => {
    beginSignedInLedgerHydration("user-a");
    persistVidsrcProgressPayload(entry);
    expect(getPlaybackProgress(key)?.watched).toBe(1200);
    expect(
      window.localStorage.getItem(GUEST_PLAYBACK_LEDGER_STORAGE_KEY),
    ).toBeNull();
    clearSignedInLedger();
    expect(getPlaybackProgress(key)).toBeNull();
  });

  it.each([
    null,
    [],
    "text",
    { ...entry, id: "1399junk" },
    { ...entry, id: "9007199254740993" },
    { ...entry, last_episode_watched: "4junk" },
    { ...entry, last_season_watched: "10001" },
    { ...entry, progress: { watched: Number.NaN, duration: 3600 } },
    {
      ...entry,
      progress: { watched: 100, duration: Number.POSITIVE_INFINITY },
    },
    { ...entry, progress: { watched: -1, duration: 3600 } },
    { ...entry, progress: { watched: 4000, duration: 3600 } },
    { ...entry, progress: { watched: 1, duration: 86401 } },
    { ...entry, progress: { watched: 1, duration: 0 } },
    { ...entry, last_updated: Number.NaN },
    { ...entry, last_updated: Number.MAX_SAFE_INTEGER },
  ])("rejects malformed or unbounded payloads (%j)", (payload) => {
    expect(normalizeVidsrcProgressPayload(payload)).toEqual([]);
    persistVidsrcProgressPayload(payload);
    expect(listPlaybackProgress()).toEqual([]);
  });

  it("rejects oversized full-history maps", () => {
    const map = Object.fromEntries(
      Array.from({ length: 101 }, (_, i) => [String(i), entry]),
    );
    expect(normalizeVidsrcProgressPayload(map)).toEqual([]);
  });

  it("accepts only the active frame's title and episode from a full map", () => {
    const frame = createFrame();
    const entries = trustedVidsrcProgressEntries(
      message(frame, {
        current: entry,
        otherTitle: { ...entry, id: "100" },
        otherEpisode: { ...entry, last_episode_watched: "5" },
      }),
    );
    expect(entries).toEqual([{ key, watched: 1200, duration: 3600 }]);
  });

  it.each([
    "http://vidsrc.wtf",
    "https://vidsrc.wtf.evil.test",
    "https://evil.test",
    "null",
    "https://vidsrc.wtf:444",
    "https://other.vidsrc.wtf",
  ])("rejects mismatched or disallowed origins (%s)", (origin) => {
    const frame = createFrame();
    expect(trustedVidsrcProgressEntries(message(frame, entry, origin))).toEqual(
      [],
    );
  });

  it("rejects an unrelated frame, missing source, and a removed frame", () => {
    const frame = createFrame();
    const unrelated = createFrame();
    unrelated.parentElement!.removeAttribute("data-hero-playback");
    expect(trustedVidsrcProgressEntries(message(unrelated))).toEqual([]);
    expect(
      trustedVidsrcProgressEntries(
        new MessageEvent("message", {
          origin: "https://vidsrc.wtf",
          data: { type: "MEDIA_DATA", data: entry },
        }),
      ),
    ).toEqual([]);
    const late = message(frame);
    frame.remove();
    expect(trustedVidsrcProgressEntries(late)).toEqual([]);
    unrelated.parentElement!.remove();
  });

  it("persists trusted messages and periodically syncs actual timestamps to the server", async () => {
    beginSignedInLedgerHydration("user-a");
    const frame = createFrame("https://vidsrc.wtf/4/tv/1399/2/4");
    const hook = renderHook(() => useVidsrcProgress());
    await act(async () => window.dispatchEvent(message(frame)));
    expect(getPlaybackProgress(key)?.watched).toBe(1200);
    expect(postWatchProgressIfSignedIn).toHaveBeenCalledWith(
      expect.objectContaining({
        ...key,
        watchedSeconds: 1200,
        durationSeconds: 3600,
      }),
    );
    await act(async () =>
      window.dispatchEvent(
        message(frame, {
          ...entry,
          progress: { watched: 1210, duration: 3600 },
        }),
      ),
    );
    expect(postWatchProgressIfSignedIn).toHaveBeenCalledTimes(1);
    expect(getPlaybackProgress(key)?.watched).toBe(1210);
    hook.unmount();
  });
});
