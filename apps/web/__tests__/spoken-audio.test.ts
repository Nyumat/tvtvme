import { describe, expect, it } from "vitest";

import { initialScrapeAudioLang } from "@/lib/scrape/audio-versions";
import {
  defaultSpokenAudioLang,
  orderSpokenAudioFirst,
  orderSpokenAudioMenu,
  pickSpokenAudioVersions,
  spokenLanguageCode,
} from "@/lib/scrape/spoken-audio";

describe("spoken audio", () => {
  it("ignores quality strings and lists English first", () => {
    expect(spokenLanguageCode("1080p")).toBeNull();
    expect(spokenLanguageCode("auto")).toBeNull();
    expect(spokenLanguageCode("English Dub")).toBe("en");
    expect(spokenLanguageCode("Malayalam")).toBe("ml");
    expect(
      pickSpokenAudioVersions([
        { language: "Hindi", url: "https://cdn.example/hi.m3u8", rank: 10 },
        { language: "1080p", url: "https://cdn.example/q.m3u8", rank: 99 },
        { language: "English", url: "https://cdn.example/en.m3u8", rank: 1 },
      ]),
    ).toEqual([
      { lang: "en", label: "English", url: "https://cdn.example/en.m3u8" },
      { lang: "hi", label: "Hindi", url: "https://cdn.example/hi.m3u8" },
    ]);
  });

  it("probes English files ahead of other dubbed files", () => {
    expect(
      orderSpokenAudioFirst([
        { language: "Hindi", url: "hi" },
        { language: "English", url: "en" },
      ]).map((item) => item.url),
    ).toEqual(["en", "hi"]);
    expect(
      orderSpokenAudioFirst([{ language: "1080p", url: "a" }]).map(
        (item) => item.url,
      ),
    ).toEqual(["a"]);
  });

  it("lists English first and Hindi last", () => {
    expect(
      orderSpokenAudioMenu([
        { lang: "hin", label: "Hindi" },
        { lang: "tam", label: "Tamil" },
        { lang: "eng", label: "English" },
        { lang: "tel", label: "Telugu" },
      ]).map((item) => item.lang),
    ).toEqual(["eng", "tam", "tel", "hin"]);
    expect(
      pickSpokenAudioVersions([
        { language: "Hindi", url: "https://cdn.example/hi.m3u8" },
        { language: "Tamil", url: "https://cdn.example/ta.m3u8" },
        { language: "English", url: "https://cdn.example/en.m3u8" },
      ]).map((version) => version.lang),
    ).toEqual(["en", "ta", "hi"]);
  });

  it("starts on English when that file is listed", () => {
    const versions = [{ lang: "hi" }, { lang: "en" }];
    expect(defaultSpokenAudioLang(versions, "hi")).toBe("en");
    expect(initialScrapeAudioLang(versions, "en")).toBe("en");
    expect(initialScrapeAudioLang(versions)).toBe("en");
    expect(initialScrapeAudioLang([{ lang: "ja" }, { lang: "en" }], "ja")).toBe(
      "ja",
    );
  });
});
