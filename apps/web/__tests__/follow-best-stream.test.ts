import { describe, expect, it } from "vitest";

import { followBestDirectStreamIndex } from "@/lib/direct/follow-best-stream";

describe("followBestDirectStreamIndex", () => {
  it("moves to the better stream before the picture is up", () => {
    expect(
      followBestDirectStreamIndex({
        settled: false,
        bestIndex: 0,
        currentIdentity: "spanish-default",
        eligibleIdentities: ["english", "spanish-default"],
      }),
    ).toBe(0);
  });

  it("keeps the playing stream after the picture is up", () => {
    expect(
      followBestDirectStreamIndex({
        settled: true,
        bestIndex: 0,
        currentIdentity: "spanish-default",
        eligibleIdentities: ["english", "spanish-default"],
      }),
    ).toBe(1);
  });
});
