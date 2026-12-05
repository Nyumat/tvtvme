import { describe, expect, it, vi } from "vitest";
import { groupCaptionOptions } from "@/lib/playback/caption-menu";
const option = (language: string, provider = "VidRock") => ({
  label: `${language} · ${provider}`,
  value: language,
  track: { language },
  select: vi.fn(),
});
describe("caption menu", () => {
  it("groups and naturally sorts files without changing selection identity", () => {
    const two = option("Arabic2");
    const off = { label: "Off", value: "off", track: null, select: vi.fn() };
    const result = groupCaptionOptions([
      off,
      option("Arabic10"),
      option("Vietnamese"),
      two,
      option("Arabic"),
    ]);
    expect(result.provider).toBe("VidRock");
    expect(result.off).toBe(off);
    expect(result.groups.map((group) => group.label)).toEqual([
      "Arabic",
      "Vietnamese",
    ]);
    expect(result.groups[0].options.map((entry) => entry.label)).toEqual([
      "Arabic",
      "Arabic 2",
      "Arabic 10",
    ]);
    expect(result.groups[0].options[1].value).toBe(two.value);
    result.groups[0].options[1].select();
    expect(two.select).toHaveBeenCalledOnce();
  });
  it("retains source labels when providers differ", () => {
    const result = groupCaptionOptions([
      option("English"),
      option("English", "Sub1x2"),
    ]);
    expect(result.provider).toBeUndefined();
    expect(result.groups[0].options.map((entry) => entry.label)).toEqual([
      "English · Sub1x2",
      "English · VidRock",
    ]);
  });
  it("retains duplicate and accessibility qualifiers and regional languages", () => {
    const duplicate = {
      ...option("en-US"),
      label: "en-US · VidRock (2)",
      value: "duplicate",
    };
    const result = groupCaptionOptions([
      option("en-US"),
      duplicate,
      option("en-GB"),
      option("English SDH2"),
      option("English"),
    ]);
    expect(
      result.groups
        .find((group) => group.label === "en-US")
        ?.options.map((entry) => entry.label),
    ).toEqual(["en-US", "en-US (2)"]);
    expect(
      result.groups
        .find((group) => group.label === "English")
        ?.options.map((entry) => entry.label),
    ).toEqual(["English", "English SDH 2"]);
    expect(result.groups.some((group) => group.label === "en-GB")).toBe(true);
  });
  it("handles no tracks", () =>
    expect(groupCaptionOptions([]).groups).toEqual([]));
});
