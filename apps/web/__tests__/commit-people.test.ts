import { partitionSettledPeople } from "@/lib/search/commit-people";
import { describe, expect, it } from "vitest";

describe("partitionSettledPeople", () => {
  it("packs cards together and posters together", () => {
    expect(
      partitionSettledPeople(["a", "b", "c", "d"], (person) =>
        person === "b" || person === "d" ? "poster" : "card",
      ),
    ).toEqual({
      cards: ["a", "c"],
      posters: ["b", "d"],
    });
  });

  it("waits until every person on the page has a slot", () => {
    expect(
      partitionSettledPeople(["a", "b", "c"], (person) =>
        person === "b" ? "pending" : "card",
      ),
    ).toBeNull();
  });
});
