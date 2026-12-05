import { describe, expect, it } from "vitest";

import {
  directSpokenAudioLang,
  isDirectScrapeStartableStream,
  isPreferredDirectScrapeStart,
  pickDirectStreamForScrape,
} from "@/lib/scrape/providers/direct";
import { SCRAPE_DIRECT_ATTEMPT_TIMEOUT_MS } from "@/lib/scrape/provider-race";

describe("pickDirectStreamForScrape", () => {
  it("skips empty urls and returns the first ranked stream with a url", () => {
    const picked = pickDirectStreamForScrape(
      [
        {
          name: "Empty",
          url: "   ",
          resolution: "2160p",
          size: 20_000_000_000,
          playback: "extended",
        },
        {
          name: "YIFY.1080p.mp4",
          url: "/api/media?u=mp4",
          resolution: "1080p",
          size: 1_000_000_000,
          playback: "direct",
          browserPlayable: true,
        },
        {
          name: "Remux.2160p.mkv",
          url: "/api/media?u=remux",
          resolution: "2160p",
          size: 30_000_000_000,
          playback: "extended",
        },
      ],
      false,
    );

    expect(picked?.url).toBe("/api/media?u=mp4");
  });

  it("picks a dubbed file ahead of an unlabeled sibling when English is requested", () => {
    const picked = pickDirectStreamForScrape(
      [
        {
          name: "A.Silent.Voice.2016.1080p.BluRay.mkv",
          url: "/api/media?u=sub",
          resolution: "1080p",
          playback: "extended",
        },
        {
          name: "A.Silent.Voice.2016.Dubbed.1080p.x264.mp4",
          url: "/api/media?u=dub",
          resolution: "1080p",
          playback: "direct",
          browserPlayable: true,
        },
      ],
      false,
      true,
    );
    expect(picked?.url).toBe("/api/media?u=dub");
    expect(
      directSpokenAudioLang(
        {
          name: "A.Silent.Voice.2016.Dubbed.1080p.x264.mp4",
        },
        "ja",
      ),
    ).toBe("en");
    expect(
      directSpokenAudioLang(
        { name: "Spirited.Away.2001.1080p.BluRay.mkv" },
        "ja",
      ),
    ).toBe("ja");
  });

  it("returns null when every stream url is empty", () => {
    expect(
      pickDirectStreamForScrape(
        [{ name: "Blank", url: "", resolution: "1080p" }],
        false,
      ),
    ).toBeNull();
  });

  it("picks a 1080p encode over a size-less UHD HDR file", () => {
    const picked = pickDirectStreamForScrape(
      [
        {
          name: "Your Name (2016 Blu-Ray) UHD HDR.mkv",
          fileName: "Твоё имя (Your Name) (2016 Blu-Ray) UHD HDR.mkv",
          url: "/api/media?u=uhd",
          resolution: "2160p",
          size: 0,
          playback: "extended",
        },
        {
          name: "Your.Name.2016.1080p.BluRay.mkv",
          url: "/api/media?u=1080",
          resolution: "1080p",
          playback: "extended",
        },
      ],
      false,
    );

    expect(picked?.url).toBe("/api/media?u=1080");
  });
});

describe("isDirectScrapeStartableStream", () => {
  it("keeps reading when the first batch is only a remux", () => {
    expect(
      isDirectScrapeStartableStream({
        name: "Scott.Pilgrim.2010.2160p.REMUX.mkv",
        url: "/api/media?u=remux",
        fileName: "Scott.Pilgrim.FraMeSToR.REMUX.mkv",
      }),
    ).toBe(false);
    expect(
      isDirectScrapeStartableStream({
        name: "Scott.Pilgrim.2010.2160p.BluRay.x265.mkv",
        url: "/api/media?u=encode",
      }),
    ).toBe(true);
  });
});

describe("isPreferredDirectScrapeStart", () => {
  it("does not treat a foreign-only encode as a preferred start", () => {
    const foreign = {
      name: "Show.S01E01.ITA.1080p.x264.mkv",
      url: "/api/media?u=ita",
      fileName: "Show.S01E01.Italian.1080p.mkv",
    };
    expect(isDirectScrapeStartableStream(foreign)).toBe(true);
    expect(isPreferredDirectScrapeStart(foreign)).toBe(false);
  });

  it("treats an untagged x264 encode as a preferred start", () => {
    expect(
      isPreferredDirectScrapeStart({
        name: "Show.S01E01.720p.WEBRip.X264.mkv",
        url: "/api/media?u=encode",
      }),
    ).toBe(true);
  });

  it("does not treat a remux as startable", () => {
    const remux = {
      name: "Scott.Pilgrim.2010.2160p.REMUX.mkv",
      url: "/api/media?u=remux",
      fileName: "Scott.Pilgrim.FraMeSToR.REMUX.mkv",
    };
    expect(isDirectScrapeStartableStream(remux)).toBe(false);
    expect(isPreferredDirectScrapeStart(remux)).toBe(false);
  });

  it("does not treat a UHD HDR file as a preferred start", () => {
    const heavy = {
      name: "Your Name (2016 Blu-Ray) UHD HDR.mkv",
      url: "/api/media?u=uhd",
      fileName: "Твоё имя (Your Name) (2016 Blu-Ray) UHD HDR.mkv",
    };
    const light = {
      name: "Movie.2016.1080p.BluRay.x264.AAC.mkv",
      url: "/api/media?u=1080",
    };
    expect(isDirectScrapeStartableStream(heavy)).toBe(true);
    expect(isPreferredDirectScrapeStart(heavy)).toBe(false);
    expect(isPreferredDirectScrapeStart(light)).toBe(true);
    expect(
      isPreferredDirectScrapeStart({
        name: "Your Name 2016 2160p_DCPRip_4k_Upscale_DV_HDR10Plus_x265.mkv",
        url: "/api/media?u=dcp",
      }),
    ).toBe(false);
    expect(
      isPreferredDirectScrapeStart({
        name: "Movie.2016.2160p.x264.AAC.mkv",
        url: "/api/media?u=4k",
      }),
    ).toBe(true);
  });

  it("does not stop discovery on an English title that names no height", () => {
    expect(
      isPreferredDirectScrapeStart({
        name: "You Can See Everything [2026, documentary, WEBRip] Original Eng + Sub (Eng, Rus)",
        url: "/api/media?u=eng",
        resolution: "Unknown",
      }),
    ).toBe(false);
    const picked = pickDirectStreamForScrape(
      [
        {
          name: "You Can See Everything [2026, documentary, WEBRip] Original Eng + Sub (Eng, Rus)",
          url: "/api/media?u=eng",
          resolution: "Unknown",
          playback: "extended",
          size: 2_160_000_000,
        },
        {
          name: "You.Can.See.Everything.2026.1080p.AMZN.WEB.DL.DDP5.1.H.264-N4B1L.mkv",
          url: "/api/media?u=h264",
          resolution: "1080p",
          playback: "extended",
          size: 12_890_000_000,
        },
      ],
      false,
      true,
    );
    expect(picked?.url).toBe("/api/media?u=h264");
  });
});

describe("direct scrape timeout", () => {
  it("caps direct at 45s during parallel races", () => {
    expect(SCRAPE_DIRECT_ATTEMPT_TIMEOUT_MS).toBe(45_000);
  });
});
