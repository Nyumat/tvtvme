import { HttpFailure, fetchEffect, fetchJsonEffect } from "@/lib/effect/http";
import { runEffect, runEffectOrNull } from "@/lib/effect/run";
import { Effect } from "effect";
import { afterEach, describe, expect, it, vi } from "vitest";

describe("shared Effect HTTP", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("keeps the typed error across the Promise boundary", async () => {
    const error = new HttpFailure({
      service: "kitsu",
      kind: "transport",
      message: "kitsu request failed",
    });

    await expect(runEffect(Effect.fail(error))).rejects.toBe(error);
    await expect(runEffectOrNull(Effect.fail(error))).resolves.toBeNull();
  });

  it("classifies transport, HTTP, and JSON failures", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockRejectedValue(new Error("socket closed")),
    );
    await expect(
      runEffect(
        fetchEffect({
          service: "kitsu",
          input: "https://kitsu.example/anime",
          timeoutMs: 1_000,
        }),
      ),
    ).rejects.toMatchObject({
      _tag: "HttpFailure",
      service: "kitsu",
      kind: "transport",
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("nope", { status: 503 })),
    );
    await expect(
      runEffect(
        fetchJsonEffect({
          service: "jikan",
          input: "https://jikan.example/anime",
          timeoutMs: 1_000,
        }),
      ),
    ).rejects.toMatchObject({
      _tag: "HttpFailure",
      service: "jikan",
      kind: "http",
      status: 503,
    });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(new Response("not-json", { status: 200 })),
    );
    await expect(
      runEffect(
        fetchJsonEffect({
          service: "anilist",
          input: "https://anilist.example",
          timeoutMs: 1_000,
        }),
      ),
    ).rejects.toMatchObject({
      _tag: "HttpFailure",
      service: "anilist",
      kind: "decode",
    });
  });

  it("uses a custom fetch implementation", async () => {
    const globalFetch = vi.fn();
    vi.stubGlobal("fetch", globalFetch);
    const fetchImpl = vi.fn().mockRejectedValue(new Error("undici down"));

    await expect(
      runEffect(
        fetchEffect({
          service: "scrape",
          input: "https://upstream.example/playlist.m3u8",
          fetchImpl,
          init: { dispatcher: { kind: "undici" } },
        }),
      ),
    ).rejects.toMatchObject({
      _tag: "HttpFailure",
      service: "scrape",
      kind: "transport",
      cause: expect.objectContaining({ message: "undici down" }),
    });
    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(globalFetch).not.toHaveBeenCalled();
  });

  it("returns decoded JSON and times out a hung request", async () => {
    vi.stubGlobal(
      "fetch",
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ id: 7 }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      ),
    );
    await expect(
      runEffect(
        fetchJsonEffect<{ id: number }>({
          service: "tmdb",
          input: "https://tmdb.example/movie/7",
          timeoutMs: 1_000,
        }),
      ),
    ).resolves.toEqual({ id: 7 });

    vi.stubGlobal(
      "fetch",
      vi.fn().mockImplementation(
        () =>
          new Promise(() => {
            // Never settles. The Effect timeout must win.
          }),
      ),
    );
    await expect(
      runEffect(
        fetchEffect({
          service: "fribb",
          input: "https://fribb.example/list.json",
          timeoutMs: 20,
        }),
      ),
    ).rejects.toMatchObject({
      _tag: "HttpFailure",
      service: "fribb",
      kind: "timeout",
    });
  });
});
