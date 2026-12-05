import { render, screen, cleanup } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SourcePlaybackStatus } from "@/components/media/controls/source-playback-status";
import type { SourcePlaybackState } from "@/lib/playback/derive-source-playback-state";
import { createProviderLookupRunner } from "@/lib/playback/provider-lookup";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

it("does not offer iframe while a provider is still being attempted", () => {
  render(
    <SourcePlaybackStatus
      state={{
        phase: "discovering",
        sources: [],
        checked: 11,
        total: 12,
        message: "Attempting Bingr",
        iframeEscape: {
          id: "vidsrc",
          name: "VidSrc",
          kind: "embed",
          status: "available",
        },
      }}
      canNextSource={false}
      canClose
      onAction={vi.fn()}
    />,
  );

  expect(screen.getByRole("status").textContent ?? "").not.toMatch(
    /Attempting|Bingr|Starting/,
  );
  expect(screen.getByRole("status").textContent ?? "").toContain(
    "Proxies may take 10-15 seconds to load.",
  );
  expect(
    screen.queryByRole("button", {
      name: "Try alternate player (may show ads)",
    }),
  ).toBeNull();
});

it("keeps provider diagnostics out of the playback error", () => {
  const diagnostic = "No 720p+ stream with English audio was found.";
  render(
    <SourcePlaybackStatus
      state={{
        phase: "error",
        failure: { category: "unknown", message: diagnostic },
        sources: [],
        fallback: {
          id: "vidsrc",
          name: "VidSrc",
          kind: "embed",
          status: "available",
        },
      }}
      canNextSource={false}
      canClose
      onAction={vi.fn()}
    />,
  );

  expect(screen.getByRole("alert").textContent).toContain(
    "Couldn't start playback",
  );
  expect(screen.queryByText(diagnostic)).toBeNull();
  expect(screen.getByRole("button", { name: "Try again" })).toBeTruthy();
  expect(
    screen.getByRole("button", { name: "Try alternate player (may show ads)" }),
  ).toBeTruthy();
});

it("uses the centered loading overlay after a server is selected", () => {
  render(
    <SourcePlaybackStatus
      state={{
        phase: "discovering",
        sources: [
          { id: "bingr", name: "Bingr", kind: "scrape", status: "pending" },
          { id: "vidsrc", name: "VidSrc", kind: "scrape", status: "waiting" },
        ],
        checked: 1,
        total: 2,
        message: "Starting Bingr",
        iframeEscape: null,
      }}
      canNextSource={false}
      canClose
      onAction={vi.fn()}
    />,
  );

  expect(screen.getByRole("status").textContent ?? "").not.toMatch(
    /Starting|Attempting|Bingr/,
  );
  expect(screen.getByRole("img", { name: "tvtvme" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "VidSrc" })).toBeNull();
});

it("keeps the centered overlay while many sources are still being checked", () => {
  render(
    <SourcePlaybackStatus
      state={{
        phase: "discovering",
        sources: [
          { id: "direct", name: "Direct", kind: "scrape", status: "failure" },
          { id: "bingr", name: "Bingr", kind: "scrape", status: "failure" },
          { id: "vidsrc", name: "VidSrc", kind: "scrape", status: "pending" },
        ],
        checked: 3,
        total: 3,
        message: "Checking 3 of 3 proxy sources",
        iframeEscape: null,
      }}
      canNextSource={false}
      canClose
      onAction={vi.fn()}
    />,
  );

  const statusText = screen.getByRole("status").textContent ?? "";
  expect(statusText).not.toContain("Checking 3 of 3 proxy sources");
  expect(statusText).not.toMatch(/Attempting|Starting/);
  expect(screen.getByRole("img", { name: "tvtvme" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: "Direct" })).toBeNull();
  expect(screen.queryByRole("button", { name: "VidSrc" })).toBeNull();
});

it("bounds an automatic lookup to fifteen seconds and aborts requests", async () => {
  vi.useFakeTimers();
  const signals: AbortSignal[] = [];
  const lookup = createProviderLookupRunner({
    providerOrder: ["alpha", "beta", "gamma"],
    buildBody: (providerId) => ({ providerId, mediaKind: "tmdb" }),
    timeoutMsFor: () => 60_000,
    requestScrape: async (_body, signal) => {
      signals.push(signal);
      return new Promise(() => {
        /* Intentionally keep discovery pending. */
      });
    },
  })({ signal: new AbortController().signal, reportItem: vi.fn() });
  await vi.advanceTimersByTimeAsync(14_999);
  expect(signals.some((signal) => signal.aborted)).toBe(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(await lookup).toBeNull();
  expect(signals.every((signal) => signal.aborted)).toBe(true);
});

it("counts attempted sources, excludes iframe options, and lists only found sources", async () => {
  const { foundSourceItems, sourceDiscoveryMessage } = await import(
    "@/lib/playback/source-discovery-progress"
  );
  const items = [
    {
      providerId: "a",
      name: "A",
      status: "success" as const,
      quality: "1080p",
    },
    { providerId: "b", name: "B", status: "pending" as const },
    { providerId: "c", name: "C", status: "waiting" as const },
    { providerId: "d", name: "D", status: "failure" as const },
  ];
  expect(foundSourceItems(items)).toEqual([items[0]]);
  expect(
    sourceDiscoveryMessage([
      ...items.map((item) => ({
        id: item.providerId,
        name: item.name,
        kind: "scrape" as const,
        status: item.status,
      })),
      { id: "embed", name: "Iframe", kind: "embed", status: "available" },
    ]),
  ).toBe("Checking 3 of 4 proxy sources");
});
