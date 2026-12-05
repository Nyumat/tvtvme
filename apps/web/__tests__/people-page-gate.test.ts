import { nextPeoplePageGate } from "@/lib/search/people-page-gate";
import { describe, expect, it } from "vitest";

describe("nextPeoplePageGate", () => {
  it("arms while the sentinel is off screen", () => {
    expect(nextPeoplePageGate(false, false, true, false, false)).toEqual({
      load: false,
      armed: true,
    });
  });

  it("loads one page when the sentinel is reached", () => {
    expect(nextPeoplePageGate(true, false, true, true, false)).toEqual({
      load: true,
      armed: false,
    });
  });

  it("does not chain another page while the sentinel stays visible", () => {
    expect(nextPeoplePageGate(true, false, true, false, false)).toEqual({
      load: false,
      armed: false,
    });
  });

  it("does not treat a settling biography as reaching the bottom", () => {
    expect(nextPeoplePageGate(true, false, true, true, true)).toEqual({
      load: false,
      armed: true,
    });
  });

  it("does not arm during that settle, so the first page cannot chain", () => {
    expect(nextPeoplePageGate(false, false, true, false, true)).toEqual({
      load: false,
      armed: false,
    });
  });

  it("stays quiet during a fetch and on the last page", () => {
    expect(nextPeoplePageGate(true, true, true, true, false).load).toBe(false);
    expect(nextPeoplePageGate(true, false, false, true, false).load).toBe(
      false,
    );
  });
});
