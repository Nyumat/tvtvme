import { describe, expect, it } from "vitest";
import {
  featureAgeLabel,
  featureVoteDelta,
  hashRateKey,
  hiddenAuthor,
  isFeedbackModerator,
  nextFeatureVote,
  parseFeatureDraft,
  parseFeatureSort,
  requestIp,
} from "@/lib/feedback/validate";

describe("parseFeatureDraft", () => {
  it("trims a request and drops empty details", () => {
    const result = parseFeatureDraft({
      title: "  HDR   playback  ",
      body: "   ",
      website: "",
    });
    expect(result).toEqual({
      ok: true,
      ignored: false,
      draft: {
        title: "HDR playback",
        body: null,
      },
    });
  });

  it("collapses line breaks in details", () => {
    const result = parseFeatureDraft({
      title: "Playback speed",
      body: "keep\n\n\n\n1.25x   please",
      website: "",
    });
    expect(result).toEqual({
      ok: true,
      ignored: false,
      draft: {
        title: "Playback speed",
        body: "keep 1.25x please",
      },
    });
  });

  it("rejects a short title", () => {
    expect(
      parseFeatureDraft({
        title: "HDR",
        body: "",
        website: "",
      }),
    ).toEqual({ ok: false, error: "Title needs at least 4 characters." });
  });

  it("ignores a filled honeypot", () => {
    expect(
      parseFeatureDraft({
        title: "Real request",
        body: "",
        website: "https://spam.test",
      }),
    ).toEqual({ ok: true, ignored: true });
  });
});

describe("hiddenAuthor", () => {
  it("keeps a signed-in profile and drops blanks", () => {
    expect(
      hiddenAuthor({
        id: "user-1",
        name: "  Ada  ",
        email: "",
        image: " https://example.com/a.png ",
      }),
    ).toEqual({
      userId: "user-1",
      name: "Ada",
      email: null,
      image: "https://example.com/a.png",
    });
  });

  it("returns null when nobody is signed in", () => {
    expect(hiddenAuthor(null)).toBeNull();
    expect(hiddenAuthor({ id: "  " })).toBeNull();
  });
});

describe("isFeedbackModerator", () => {
  it("allows only that mailbox, in any case", () => {
    expect(isFeedbackModerator("nyumat18@gmail.com")).toBe(true);
    expect(isFeedbackModerator("  Nyumat18@Gmail.com ")).toBe(true);
    expect(isFeedbackModerator("nyumat18@gmail.com ")).toBe(true);
    expect(isFeedbackModerator("someone@gmail.com")).toBe(false);
    expect(isFeedbackModerator("nyumat18@gmail.com.evil")).toBe(false);
    expect(isFeedbackModerator(null)).toBe(false);
    expect(isFeedbackModerator(undefined)).toBe(false);
    expect(isFeedbackModerator("")).toBe(false);
  });
});

describe("feature votes", () => {
  it("clears a repeated arrow and switches the other way", () => {
    expect(nextFeatureVote(null, "up")).toBe("up");
    expect(nextFeatureVote("up", "up")).toBeNull();
    expect(nextFeatureVote("up", "down")).toBe("down");
    expect(nextFeatureVote("down", "down")).toBeNull();
    expect(nextFeatureVote("down", "up")).toBe("up");
  });

  it("scores an upvote as +1, a downvote as -1, and a switch as 2", () => {
    expect(featureVoteDelta(null, "up")).toBe(1);
    expect(featureVoteDelta("up", null)).toBe(-1);
    expect(featureVoteDelta(null, "down")).toBe(-1);
    expect(featureVoteDelta("down", null)).toBe(1);
    expect(featureVoteDelta("up", "down")).toBe(-2);
    expect(featureVoteDelta("down", "up")).toBe(2);
  });
});

describe("parseFeatureSort", () => {
  it("defaults to top", () => {
    expect(parseFeatureSort(undefined)).toBe("top");
    expect(parseFeatureSort("new")).toBe("new");
    expect(parseFeatureSort(["new"])).toBe("new");
    expect(parseFeatureSort("old")).toBe("top");
  });
});

describe("featureAgeLabel", () => {
  const now = new Date("2026-11-17T12:00:00.000Z");

  it("formats short ages", () => {
    expect(featureAgeLabel(new Date("2026-11-17T11:59:20.000Z"), now)).toBe(
      "now",
    );
    expect(featureAgeLabel(new Date("2026-11-17T11:55:00.000Z"), now)).toBe(
      "5m",
    );
    expect(featureAgeLabel(new Date("2026-11-17T10:00:00.000Z"), now)).toBe(
      "2h",
    );
    expect(featureAgeLabel(new Date("2026-11-14T12:00:00.000Z"), now)).toBe(
      "3d",
    );
  });

  it("formats older dates in UTC", () => {
    expect(featureAgeLabel(new Date("2026-10-01T00:00:00.000Z"), now)).toBe(
      "Oct 1",
    );
  });
});

describe("request identity helpers", () => {
  it("reads the first forwarded address", () => {
    const headers = new Headers({
      "x-forwarded-for": "203.0.113.8, 10.0.0.1",
    });
    expect(requestIp(headers)).toBe("203.0.113.8");
  });

  it("hashes a rate key without keeping the raw value", () => {
    const hashed = hashRateKey("203.0.113.8", "secret");
    expect(hashed).toHaveLength(32);
    expect(hashed).not.toContain("203.0.113.8");
    expect(hashRateKey("203.0.113.8", "secret")).toBe(hashed);
  });
});
