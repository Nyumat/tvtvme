import { describe, expect, it } from "vitest";

import { shouldApplyMalPatchResponse } from "@/lib/mal/list-index-shared";
import {
  notifyPlaybackProgressChanged,
  PLAYBACK_PROGRESS_CHANGED_EVENT,
  PLAYBACK_PROGRESS_SYNCED_EVENT,
  subscribePlaybackProgressChanged,
} from "@/lib/playback/progress-change-events";
import {
  GUEST_PLAYBACK_LEDGER_STORAGE_KEY,
  readLedgerMap,
  resetGuestLedger,
} from "@/lib/playback/progress-ledger-facade";
import { legacyStorageKey } from "@/lib/storage/legacy-key";

describe("shouldApplyMalPatchResponse", () => {
  it("accepts only the latest patch generation", () => {
    expect(shouldApplyMalPatchResponse(2, 2)).toBe(true);
    expect(shouldApplyMalPatchResponse(1, 2)).toBe(false);
  });
});

describe("playback progress change events", () => {
  it.each([GUEST_PLAYBACK_LEDGER_STORAGE_KEY, null])(
    "notifies subscribers when another tab changes guest storage (%s)",
    (key) => {
      let count = 0;
      const unsubscribe = subscribePlaybackProgressChanged(() => {
        count += 1;
      });
      window.dispatchEvent(new StorageEvent("storage", { key }));
      unsubscribe();
      expect(count).toBe(1);
    },
  );

  it("dispatches a custom event when progress changes", () => {
    let count = 0;
    const unsubscribe = subscribePlaybackProgressChanged(() => {
      count += 1;
    });

    notifyPlaybackProgressChanged();
    unsubscribe();

    expect(count).toBe(1);
  });

  it("exposes stable event names", () => {
    expect(PLAYBACK_PROGRESS_CHANGED_EVENT).toBe(
      "tvtvme:playback-progress-changed",
    );
    expect(PLAYBACK_PROGRESS_SYNCED_EVENT).toBe(
      "tvtvme:playback-progress-synced",
    );
  });

  it("copies a legacy guest ledger onto the tvtvme key and removes it", () => {
    resetGuestLedger();
    const legacy = legacyStorageKey(GUEST_PLAYBACK_LEDGER_STORAGE_KEY);
    const value = JSON.stringify({
      progress: {
        "movie:550::": { watched: 10, duration: 100, updatedAt: 1 },
      },
      lastTvEpisodes: {},
    });
    window.localStorage.setItem(legacy!, value);

    try {
      expect(GUEST_PLAYBACK_LEDGER_STORAGE_KEY).toBe("tvtvme.playback.guest");
      expect(readLedgerMap()["movie:550::"]?.watched).toBe(10);
      expect(
        window.localStorage.getItem(GUEST_PLAYBACK_LEDGER_STORAGE_KEY),
      ).toBe(value);
      expect(window.localStorage.getItem(legacy!)).toBeNull();
    } finally {
      resetGuestLedger();
    }
  });
});
