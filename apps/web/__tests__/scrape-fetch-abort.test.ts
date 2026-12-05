import { afterEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({
  fetch: vi.fn(),
  curl: vi.fn(),
}));

vi.mock("undici", () => ({
  fetch: state.fetch,
  Agent: class Agent {},
  Pool: class Pool {},
  ProxyAgent: class ProxyAgent {},
}));

vi.mock("@/lib/scrape/curl-response", () => ({
  fetchCurlResponse: state.curl,
  curlCompressesResponse: () => false,
}));

import {
  resetScrapeHostEgressPreferences,
  scrapeFetch,
} from "@/lib/scrape/fetch";

const hangUntilAbort = (_url: string, init?: RequestInit) =>
  new Promise<Response>((_resolve, reject) => {
    const signal = init?.signal;
    const fail = () => reject(new DOMException("Aborted", "AbortError"));
    if (!signal) {
      reject(new Error("missing signal"));
      return;
    }
    if (signal.aborted) {
      fail();
      return;
    }
    signal.addEventListener("abort", fail, { once: true });
  });

describe("scrapeFetch caller abort", () => {
  const previousProxy = process.env.SCRAPE_PROXY_URL;
  const previousPreferDirect = process.env.SCRAPE_PREFER_DIRECT;

  afterEach(() => {
    state.fetch.mockReset();
    state.curl.mockReset();
    resetScrapeHostEgressPreferences();
    if (previousProxy === undefined) delete process.env.SCRAPE_PROXY_URL;
    else process.env.SCRAPE_PROXY_URL = previousProxy;
    if (previousPreferDirect === undefined)
      delete process.env.SCRAPE_PREFER_DIRECT;
    else process.env.SCRAPE_PREFER_DIRECT = previousPreferDirect;
    vi.restoreAllMocks();
  });

  it("stops before any attempt when the caller is already aborted", async () => {
    delete process.env.SCRAPE_PROXY_URL;
    const controller = new AbortController();
    controller.abort();

    await expect(
      scrapeFetch("https://kwik.cx/e/abc", { signal: controller.signal }),
    ).rejects.toMatchObject({ name: "AbortError" });
    expect(state.fetch).not.toHaveBeenCalled();
    expect(state.curl).not.toHaveBeenCalled();
  });

  it("stops during the retry delay and does not start the next attempt", async () => {
    delete process.env.SCRAPE_PROXY_URL;
    const realSetTimeout = globalThis.setTimeout.bind(globalThis);
    let retryDelay: (() => void) | undefined;
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((
      handler: TimerHandler,
      timeout?: number,
      ...args: unknown[]
    ) => {
      if (timeout === 750) {
        retryDelay = () => {
          if (typeof handler === "function") handler();
        };
        return 1 as unknown as ReturnType<typeof setTimeout>;
      }
      return realSetTimeout(handler, timeout, ...(args as []));
    }) as typeof setTimeout);

    const controller = new AbortController();
    state.fetch.mockImplementation(() => {
      if (state.fetch.mock.calls.length > 1) {
        return new Promise(() => undefined);
      }
      return Promise.reject(new Error("upstream down"));
    });

    const pending = scrapeFetch("https://example.com/watch", {
      signal: controller.signal,
    });
    const rejected = expect(pending).rejects.toMatchObject({
      name: "AbortError",
    });

    await vi.waitFor(() => {
      expect(retryDelay).toBeTypeOf("function");
    });
    expect(state.fetch).toHaveBeenCalledTimes(1);
    controller.abort();
    await rejected;
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(state.curl).not.toHaveBeenCalled();
    retryDelay = undefined;
  });

  it("stops an in-flight attempt before proxy egress or curl", async () => {
    process.env.SCRAPE_PROXY_URL = "http://127.0.0.1:9";
    delete process.env.SCRAPE_PREFER_DIRECT;
    resetScrapeHostEgressPreferences();
    state.fetch.mockImplementation(hangUntilAbort);

    const controller = new AbortController();
    const pending = scrapeFetch("https://kwik.cx/e/abc", {
      signal: controller.signal,
    });
    await vi.waitFor(() => {
      expect(state.fetch).toHaveBeenCalledTimes(1);
    });
    controller.abort();

    await expect(pending).rejects.toMatchObject({ name: "AbortError" });
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(state.curl).not.toHaveBeenCalled();
  });

  it("still uses curl when the caller has not aborted", async () => {
    delete process.env.SCRAPE_PROXY_URL;
    state.fetch.mockRejectedValue(new Error("reset"));
    state.curl.mockResolvedValue(new Response("ok", { status: 200 }));

    const response = await scrapeFetch("https://kwik.cx/e/abc", {
      retryAttempts: 1,
    });

    expect(response.status).toBe(200);
    expect(state.fetch).toHaveBeenCalledTimes(1);
    expect(state.curl).toHaveBeenCalledTimes(1);
  });
});
