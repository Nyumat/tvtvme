import { describe, expect, it } from "vitest";

import {
  pinLastSuccessfulProvider,
  readLastSuccessfulProvider,
  rememberLastSuccessfulProvider,
} from "@/lib/playback/last-successful-source";

describe("pinLastSuccessfulProvider", () => {
  const order = ["vidsrc", "vidrock", "vidlink", "2embed"];

  it("moves a known provider to the front and keeps the rest in order", () => {
    expect(pinLastSuccessfulProvider(order, "vidlink")).toEqual([
      "vidlink",
      "vidsrc",
      "vidrock",
      "2embed",
    ]);
  });

  it("returns a copy when the provider is already first or absent", () => {
    expect(pinLastSuccessfulProvider(order, "vidsrc")).toEqual(order);
    expect(pinLastSuccessfulProvider(order, "vidsrc")).not.toBe(order);
    expect(pinLastSuccessfulProvider(order, "gone")).toEqual(order);
    expect(pinLastSuccessfulProvider(order, undefined)).toEqual(order);
    expect(pinLastSuccessfulProvider(order, null)).toEqual(order);
    expect(pinLastSuccessfulProvider(order, "  ")).toEqual(order);
  });

  it("drops duplicate copies of the pinned id", () => {
    expect(
      pinLastSuccessfulProvider(["vidsrc", "vidlink", "vidsrc"], "vidsrc"),
    ).toEqual(["vidsrc", "vidlink"]);
  });

  it("remembers the provider that played a lookup", () => {
    expect(readLastSuccessfulProvider("ep-remember")).toBeNull();
    rememberLastSuccessfulProvider("ep-remember", "vidlink");
    expect(readLastSuccessfulProvider("ep-remember")).toBe("vidlink");
    rememberLastSuccessfulProvider("ep-remember", "  ");
    expect(readLastSuccessfulProvider("ep-remember")).toBe("vidlink");
    rememberLastSuccessfulProvider("  ", "vidsrc");
    expect(readLastSuccessfulProvider("")).toBeNull();
  });
});
