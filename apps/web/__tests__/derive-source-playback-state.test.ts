import { describe, expect, it } from "vitest";

import {
  deriveSourcePlaybackState,
  formatElapsed,
  iframeEscapeSource,
  statusPanelActions,
  type SourceView,
} from "@/lib/playback/derive-source-playback-state";
import {
  playbackFailureFromMessage,
  playbackFailureFromReason,
} from "@/lib/playback/playback-failure";
import { SCRAPE_LOOKUP_TIMEOUT_MS } from "@/lib/scrape/provider-race";
import { sourceDiscoveryMessage } from "@/lib/playback/source-discovery-progress";

const embed: SourceView = {
  id: "vidsrc",
  name: "VidSrc",
  kind: "embed",
  status: "available",
};

const scrape = (id: string, status: SourceView["status"]): SourceView => ({
  id,
  name: id.toUpperCase(),
  kind: "scrape",
  status,
});

describe("deriveSourcePlaybackState", () => {
  it("counts proxy sources and hides the iframe escape until a real signal", () => {
    const sources = [
      scrape("a", "success"),
      scrape("b", "pending"),
      scrape("c", "waiting"),
      scrape("d", "failure"),
      embed,
    ];
    expect(sourceDiscoveryMessage(sources)).toBe(
      "Checking 3 of 4 proxy sources",
    );

    const discovering = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: "scraping",
      hasManifest: false,
      mediaReady: false,
      stillWaiting: false,
      elapsedMs: SCRAPE_LOOKUP_TIMEOUT_MS - 1,
      sources,
      error: null,
    });
    expect(discovering?.phase).toBe("discovering");
    if (discovering?.phase !== "discovering") {
      return;
    }
    expect(discovering.checked).toBe(3);
    expect(discovering.total).toBe(4);
    expect(discovering.message).toBe("");
    expect(discovering.iframeEscape).toBeNull();
    expect(
      statusPanelActions(discovering, { canNextSource: false, canClose: true }),
    ).toEqual([]);
  });

  it("offers iframe after two settled failures without invoking it", () => {
    const sources = [scrape("a", "failure"), scrape("b", "failure"), embed];
    expect(iframeEscapeSource([...sources, scrape("c", "pending")])).toBeNull();
    expect(iframeEscapeSource(sources)?.id).toBe("vidsrc");
    const state = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: "scraping",
      hasManifest: false,
      mediaReady: false,
      stillWaiting: false,
      elapsedMs: 0,
      sources,
      error: null,
    });
    expect(state?.phase).toBe("discovering");
    if (state?.phase !== "discovering") {
      return;
    }
    expect(
      statusPanelActions(state, { canNextSource: false, canClose: true }),
    ).toEqual([]);
  });

  it("keeps the iframe button hidden while a source is still being checked", () => {
    const sources = [scrape("a", "pending"), embed];
    expect(iframeEscapeSource(sources)).toBeNull();
    expect(iframeEscapeSource([scrape("a", "failure"), embed])?.id).toBe(
      "vidsrc",
    );
  });

  it("leaves the pre-stream status line blank while a source is being checked", () => {
    const sources = [
      scrape("alpha", "pending"),
      scrape("beta", "waiting"),
      embed,
    ];
    const state = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: "scraping",
      hasManifest: false,
      mediaReady: true,
      stillWaiting: false,
      elapsedMs: 0,
      sources,
      error: null,
    });
    expect(state).toMatchObject({
      phase: "discovering",
      message: "",
    });
  });

  it("keeps the pre-stream line blank and omits the server while still waiting", () => {
    const source = scrape("provider", "success");
    const starting = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: "playing",
      hasManifest: true,
      mediaReady: false,
      stillWaiting: false,
      elapsedMs: 30_000,
      sources: [source],
      error: null,
      boundSource: source,
    });
    expect(starting).toEqual({
      phase: "starting",
      source,
      message: "",
    });

    const waiting = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: "playing",
      hasManifest: true,
      mediaReady: false,
      stillWaiting: true,
      elapsedMs: 45_000,
      sources: [source],
      error: null,
      boundSource: source,
    });
    expect(waiting).toEqual({
      phase: "still-there",
      source,
      message: "Still waiting · 45s",
      elapsedMs: 45_000,
    });
    expect(formatElapsed(65_000)).toBe("1m 05s");
  });

  it("returns success once media is ready and error when the scrape fails", () => {
    const ready = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: "playing",
      hasManifest: true,
      mediaReady: true,
      stillWaiting: false,
      elapsedMs: 1_000,
      sources: [],
      error: null,
    });
    expect(ready?.phase).toBe("success");

    const failed = deriveSourcePlaybackState({
      isDirectMode: false,
      scrapeStatus: "error",
      hasManifest: false,
      mediaReady: false,
      stillWaiting: false,
      elapsedMs: 0,
      sources: [embed],
      error: "No playable source found.",
    });
    expect(failed?.phase).toBe("error");
    if (failed?.phase !== "error") {
      return;
    }
    expect(failed.failure.category).toBe("all-sources-exhausted");
    expect(failed.failure.message).toBe("No playable source found.");
    expect(failed.fallback?.id).toBe("vidsrc");
    expect(
      statusPanelActions(failed, { canNextSource: true, canClose: true }).map(
        (action) => action.id,
      ),
    ).toEqual(["retry", "next-source", "iframe"]);
  });

  it("keeps a direct failure on the error phase", () => {
    const failed = deriveSourcePlaybackState({
      isDirectMode: true,
      scrapeStatus: "idle",
      directStatus: "error",
      hasManifest: false,
      mediaReady: false,
      stillWaiting: false,
      elapsedMs: 0,
      sources: [],
      error: "All direct streams failed playback",
    });
    expect(failed?.phase).toBe("error");
    if (failed?.phase !== "error") {
      return;
    }
    expect(failed.failure.category).toBe("all-sources-exhausted");
  });
});

describe("playback failure taxonomy", () => {
  it("maps engine reasons and raw messages onto one failure shape", () => {
    expect(playbackFailureFromReason("source_forbidden").httpStatus).toBe(403);
    expect(playbackFailureFromReason("transcode_failed").category).toBe(
      "transcode",
    );
    expect(playbackFailureFromReason("decode_failed").category).toBe("decode");
    expect(playbackFailureFromReason("start_timeout").category).toBe("timeout");
    expect(playbackFailureFromReason("all_exhausted").category).toBe(
      "all-sources-exhausted",
    );
    expect(playbackFailureFromReason("no_engine").recoverable).toBe(false);

    expect(
      playbackFailureFromMessage("This stream didn't start.").category,
    ).toBe("timeout");
    expect(
      playbackFailureFromMessage("Playback blocked by adblock").category,
    ).toBe("adblock");
    expect(playbackFailureFromMessage("offline").category).toBe("network");
    expect(
      playbackFailureFromMessage("Playback is paused for maintenance.")
        .category,
    ).toBe("maintenance");
    expect(playbackFailureFromMessage(null).message).toBe(
      "Playback failed for this stream.",
    );
  });
});
