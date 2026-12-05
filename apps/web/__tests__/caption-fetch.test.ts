import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({
  lookup: vi.fn(),
  destroy: vi.fn(),
  agents: [] as Array<{ connect: { lookup: (...args: unknown[]) => void } }>,
}));
vi.mock("server-only", () => ({}));
vi.mock("node:dns/promises", () => ({
  lookup: state.lookup,
  default: { lookup: state.lookup },
}));
vi.mock("undici", () => ({
  Agent: class {
    constructor(options: (typeof state.agents)[number]) {
      state.agents.push(options);
    }
    destroy = state.destroy;
  },
}));
import {
  CaptionFetchError,
  fetchCaptionResponse,
  isPublicCaptionAddress,
  validateCaptionTarget,
} from "@/lib/scrape/caption-fetch";
const fetchMock = vi.fn();
const options = () => ({
  signal: new AbortController().signal,
  referer: "https://provider.example/",
  cookies: "session=private",
});
beforeEach(() => {
  vi.stubGlobal("fetch", fetchMock);
  fetchMock.mockReset();
  state.destroy.mockReset().mockResolvedValue(undefined);
  state.lookup.mockReset();
  state.agents.length = 0;
});
afterEach(() => vi.unstubAllGlobals());
describe("safe caption transport", () => {
  it("rejects non-web schemes, credentials, private and special targets", () => {
    for (const url of [
      "file:///etc/passwd",
      "https://user:secret@example.org/",
      "https://localhost/",
      "https://127.1/",
      "https://169.254.169.254/",
      "https://[::ffff:127.0.0.1]/",
      "https://metadata.internal/",
    ])
      expect(() => validateCaptionTarget(url)).toThrow(CaptionFetchError);
    for (const ip of [
      "0.0.0.0",
      "10.1.2.3",
      "100.64.0.1",
      "172.16.0.1",
      "192.168.1.1",
      "198.18.0.1",
      "224.0.0.1",
      "::1",
      "fe80::1",
      "fc00::1",
      "2001:db8::1",
      "2002:c000:201::1",
    ])
      expect(isPublicCaptionAddress(ip)).toBe(false);
    expect(isPublicCaptionAddress("1.1.1.1")).toBe(true);
    expect(isPublicCaptionAddress("2606:4700:4700::1111")).toBe(true);
  });
  it("follows vetted redirects while removing cross-origin cookies", async () => {
    fetchMock
      .mockResolvedValueOnce(
        new Response("", {
          status: 302,
          headers: { location: "https://alternate.example/sub.vtt" },
        }),
      )
      .mockResolvedValueOnce(
        new Response("WEBVTT", { headers: { "content-type": "text/plain" } }),
      );
    const result = await fetchCaptionResponse(
      "https://captions.example/sub.vtt",
      options(),
    );
    expect(fetchMock.mock.calls[0]?.[1]).toMatchObject({
      redirect: "manual",
      headers: { Cookie: "session=private" },
    });
    expect(fetchMock.mock.calls[1]?.[1].headers.Cookie).toBeUndefined();
    expect(result.url).toBe("https://alternate.example/sub.vtt");
    expect(state.destroy).not.toHaveBeenCalled();
    await result.dispose();
    expect(state.destroy).toHaveBeenCalledTimes(1);
  });
  it("rejects redirected private targets and HTTPS downgrades", async () => {
    for (const target of ["https://127.0.0.1/", "http://public.example/"]) {
      fetchMock.mockResolvedValueOnce(
        new Response("", { status: 302, headers: { location: target } }),
      );
      await expect(
        fetchCaptionResponse("https://captions.example/", options()),
      ).rejects.toMatchObject({ code: "unsafe-target" });
    }
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
  it("bounds redirect loops and disposes transport", async () => {
    fetchMock.mockImplementation(
      async () =>
        new Response("", { status: 302, headers: { location: "/again" } }),
    );
    await expect(
      fetchCaptionResponse("https://captions.example/", options()),
    ).rejects.toMatchObject({ code: "http-permanent" });
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(state.destroy).toHaveBeenCalledTimes(1);
  });
  it("pins socket DNS results and rejects mixed public/private answers", async () => {
    fetchMock.mockResolvedValue(new Response("WEBVTT"));
    const resource = await fetchCaptionResponse(
      "https://captions.example/",
      options(),
    );
    const lookup = state.agents[0]?.connect.lookup;
    expect(lookup).toBeTypeOf("function");
    state.lookup.mockResolvedValueOnce([{ address: "1.1.1.1", family: 4 }]);
    const answer = await new Promise<unknown[]>((resolve) =>
      lookup?.("captions.example", { all: true }, (...args: unknown[]) =>
        resolve(args),
      ),
    );
    expect(answer).toEqual([null, [{ address: "1.1.1.1", family: 4 }]]);
    state.lookup.mockResolvedValueOnce([
      { address: "1.1.1.1", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ]);
    const unsafe = await new Promise<unknown[]>((resolve) =>
      lookup?.("captions.example", {}, (...args: unknown[]) => resolve(args)),
    );
    expect(unsafe[0]).toMatchObject({ code: "unsafe-target" });
    await resource.dispose();
  });
  it("preserves security errors nested in fetch causes and classifies network failures", async () => {
    fetchMock
      .mockRejectedValueOnce(
        new TypeError("fetch failed", {
          cause: new CaptionFetchError("unsafe-target"),
        }),
      )
      .mockRejectedValueOnce(new TypeError("fetch failed"));
    await expect(
      fetchCaptionResponse("https://captions.example/", options()),
    ).rejects.toMatchObject({ code: "unsafe-target" });
    await expect(
      fetchCaptionResponse("https://captions.example/", options()),
    ).rejects.toMatchObject({ code: "network" });
  });
});
