import { describe, expect, it } from "vitest";
import { tabIndicatorTransitionName } from "@/components/view-transitions/tab-view-transition";

describe("tabIndicatorTransitionName", () => {
  it("produces a valid custom-ident from a React useId", () => {
    expect(tabIndicatorTransitionName("«r0»")).toBe("media-kind-indicator-r0");
    expect(tabIndicatorTransitionName(":r1:")).toBe("media-kind-indicator-r1");
    expect(tabIndicatorTransitionName("_r_2_")).toBe(
      "media-kind-indicator-_r_2_",
    );
  });

  it("keeps distinct ids distinct", () => {
    expect(tabIndicatorTransitionName(":r1:")).not.toBe(
      tabIndicatorTransitionName(":r2:"),
    );
  });
});
