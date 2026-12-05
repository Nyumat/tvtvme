import { afterEach, describe, expect, it, vi } from "vitest";
import { probeBrowserStream } from "@/lib/playback/browser-stream-probe";

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("browser stream eligibility", () => {
  it("rejects an HLS CDN that fails CORS before the player is mounted", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new TypeError("Failed to fetch")),
    );
    expect(
      await probeBrowserStream(
        "https://hcdn3.hakunaymatata.com/video.m3u8?sign=valid",
        new AbortController().signal,
      ),
    ).toBe("rejected");
  });

  it("accepts playable range responses and cancels the body without forwarding credentials", async () => {
    const response = new Response(new Uint8Array(2), {
      status: 206,
      headers: { "content-type": "video/mp4" },
    });
    const cancel = vi.spyOn(response.body!, "cancel");
    const fetcher = vi.fn().mockResolvedValue(response);
    vi.stubGlobal("fetch", fetcher);
    expect(
      await probeBrowserStream(
        "https://cdn.example/playlist.m3u8",
        new AbortController().signal,
      ),
    ).toBe("playable");
    expect(fetcher.mock.calls[0][1]).toMatchObject({
      mode: "cors",
      credentials: "omit",
      referrerPolicy: "no-referrer",
      headers: { Range: "bytes=0-1" },
    });
    expect(cancel).toHaveBeenCalledOnce();
  });

  it("rejects successful HTML challenge pages", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response("Challenge", {
          headers: { "content-type": "text/html" },
        }),
      ),
    );
    expect(
      await probeBrowserStream(
        "https://cdn.example/playlist.m3u8",
        new AbortController().signal,
      ),
    ).toBe("rejected");
  });

  it("bounds stalled playlist requests and clears its timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      vi.fn(
        (_url, init) =>
          new Promise((_resolve, reject) =>
            init.signal.addEventListener("abort", () =>
              reject(new DOMException("Aborted", "AbortError")),
            ),
          ),
      ),
    );
    const pending = probeBrowserStream(
      "https://cdn.example/playlist.m3u8",
      new AbortController().signal,
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await pending).toBe("rejected");
    expect(vi.getTimerCount()).toBe(0);
  });

  it("accepts a progressive file the media element can open", async () => {
    mockVideoElement("loadedmetadata");
    expect(
      await probeBrowserStream(
        "https://cdn.example/video.mp4?sign=1",
        new AbortController().signal,
      ),
    ).toBe("playable");
  });

  it("rejects a progressive file the media element cannot decode", async () => {
    mockVideoElement("error");
    expect(
      await probeBrowserStream(
        "https://bcdn.hakunaymatata.com/resource/h265/file.mp4?sign=1",
        new AbortController().signal,
      ),
    ).toBe("rejected");
  });

  it("leaves a hung progressive file inconclusive", async () => {
    vi.useFakeTimers();
    mockVideoElement("silent");
    const pending = probeBrowserStream(
      "https://cdn.example/video.mp4",
      new AbortController().signal,
    );
    await vi.advanceTimersByTimeAsync(2_000);
    expect(await pending).toBe("inconclusive");
  });
});

function mockVideoElement(outcome: "loadedmetadata" | "error" | "silent") {
  const original = document.createElement.bind(document);
  vi.spyOn(document, "createElement").mockImplementation((tagName: string) => {
    if (tagName !== "video") {
      return original(tagName);
    }
    const listeners = new Map<string, Array<() => void>>();
    const video = original("video");
    vi.spyOn(video, "addEventListener").mockImplementation(((
      type: string,
      listener: EventListener,
    ) => {
      const list = listeners.get(type) ?? [];
      list.push(() => listener(new Event(type)));
      listeners.set(type, list);
    }) as typeof video.addEventListener);
    vi.spyOn(video, "load").mockImplementation(() => undefined);
    Object.defineProperty(video, "src", {
      configurable: true,
      set() {
        if (outcome === "silent") return;
        for (const listener of listeners.get(outcome) ?? []) listener();
      },
    });
    return video;
  });
}
