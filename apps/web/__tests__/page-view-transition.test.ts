import { describe, expect, it } from "vitest";
import { PAGE_UPDATE_TRANSITION } from "@/components/view-transitions/page-view-transition";

describe("page view transition classes", () => {
  it("crossfades only an explicit nav-query update", () => {
    expect(PAGE_UPDATE_TRANSITION["nav-query"]).toBe("nav-query");
    expect(PAGE_UPDATE_TRANSITION.default).toBe("none");
  });
});
