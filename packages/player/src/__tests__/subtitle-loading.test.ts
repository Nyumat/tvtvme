import { afterEach, describe, expect, it, vi } from "vitest";
vi.mock("../render/DASHPlayerWrapper", () => ({ DASHPlayerWrapper: class {} }));
import { MoviPlayer } from "../core/MoviPlayer";

const makePlayer = () =>
  Object.assign(Object.create(MoviPlayer.prototype), {
    _subtitleLoadGeneration: 0,
    _subtitleLoadController: null,
    _externalSubTimer: null,
    _subtitleTracks: [
      { id: "a", url: "https://example.com/a.vtt", lang: "en", label: "A" },
      { id: "b", url: "https://example.com/b.vtt", lang: "en", label: "B" },
    ],
    _activeExternalSubtitleId: "",
    presentationMode: "canvas",
    videoRenderer: { clearSubtitles: vi.fn(), setSubtitleFormat: vi.fn() },
    emit: vi.fn(),
    selectSubtitleTrack: vi.fn(),
    startExternalSubtitles: vi.fn(),
    trackManager: {
      selectSubtitleTrack: vi.fn(),
      getActiveSubtitleTrack: vi.fn(),
    },
  }) as MoviPlayer;
const vtt = "WEBVTT\n\n00:01.000 --> 00:02.000\nHello\n";
afterEach(() => vi.unstubAllGlobals());

describe("subtitle loading ownership", () => {
  it("accepts optional-hour VTT timestamps and rejects empty caption bodies", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(vtt))
        .mockResolvedValueOnce(new Response("<html>Error</html>")),
    );
    const player = makePlayer();
    expect(await player.selectExternalSubtitle("a")).toBe(true);
    expect(await player.selectExternalSubtitle("b")).toBe(false);
    expect(player.getSubtitleLangs().some((track) => track.active)).toBe(false);
  });

  it("ignores a superseded response even when fetch disregards cancellation", async () => {
    let completeA!: (value: Response) => void;
    const fetcher = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve) => {
            completeA = resolve;
          }),
      )
      .mockResolvedValueOnce(new Response(vtt));
    vi.stubGlobal("fetch", fetcher);
    const player = makePlayer();
    const a = player.selectExternalSubtitle("a");
    expect(await player.selectExternalSubtitle("b")).toBe(true);
    completeA(new Response(vtt));
    expect(await a).toBe(false);
    expect(player.getSubtitleLangs().find((track) => track.active)?.id).toBe(
      "b",
    );
  });

  it("keeps off authoritative while a request completes", async () => {
    let complete!: (value: Response) => void;
    vi.stubGlobal(
      "fetch",
      vi.fn(
        () =>
          new Promise<Response>((resolve) => {
            complete = resolve;
          }),
      ),
    );
    const player = makePlayer();
    const pending = player.selectExternalSubtitle("a");
    expect(await player.selectExternalSubtitle(null)).toBe(true);
    complete(new Response(vtt));
    expect(await pending).toBe(false);
    expect(player.getSubtitleLangs().some((track) => track.active)).toBe(false);
  });
});
