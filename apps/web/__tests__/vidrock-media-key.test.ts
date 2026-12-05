import { describe, expect, it } from "vitest";

import {
  collapseVidrockSameAssetVersions,
  vidrockHlsMpsId,
} from "@/lib/scrape/vidrock-media-key";

const HLS_MPS_ID = "71833afd78ade2434da06215bc65a31de5a022d4";

const hlsMpsUrl = (
  host: string,
  height: number,
  index: number,
  id = HLS_MPS_ID,
) => `https://${host}/hls_mps/${id}/${height}/index_${index}.m3u8`;

describe("vidrockHlsMpsId", () => {
  it("reads the 40-hex id and ignores host, height, index, and query", () => {
    expect(
      vidrockHlsMpsId(
        `https://img1.fcxmb.com/hls_mps/${HLS_MPS_ID}/720/index_266.m3u8?Expires=1`,
      ),
    ).toBe(HLS_MPS_ID);
  });

  it("lowercases an uppercase hex id", () => {
    expect(
      vidrockHlsMpsId(
        "https://img1.hscow.com/hls_mps/71833AFD78ADE2434DA06215BC65A31DE5A022D4/480/index_287.m3u8",
      ),
    ).toBe(HLS_MPS_ID);
  });

  it("returns null when the path is not an hls_mps asset", () => {
    expect(vidrockHlsMpsId("https://vercetti.org/movie/abc/bigtits.m3u8")).toBe(
      null,
    );
  });
});

describe("collapseVidrockSameAssetVersions", () => {
  it("drops English Lyra 720 index_266 and Hindi Vega 720 index_287 with the same id", () => {
    expect(
      collapseVidrockSameAssetVersions([
        {
          lang: "en",
          label: "English",
          url: `${hlsMpsUrl("img1.fcxmb.com", 720, 266)}?Expires=1`,
        },
        {
          lang: "hi",
          label: "Hindi",
          url: hlsMpsUrl("img1.hscow.com", 720, 287),
        },
      ]),
    ).toEqual([]);
  });

  it("drops English 480 index_287 and Telugu 480 index_266 with the same id", () => {
    expect(
      collapseVidrockSameAssetVersions([
        {
          lang: "en",
          label: "English",
          url: hlsMpsUrl("img1.fcxmb.com", 480, 287),
        },
        {
          lang: "te",
          label: "Telugu",
          url: hlsMpsUrl("img1.hscow.com", 480, 266),
        },
      ]),
    ).toEqual([]);
  });

  it("keeps distinct files as a menu with English first", () => {
    const english = {
      lang: "en",
      label: "English",
      url: "https://cdn.example/english.m3u8",
    };
    const hindi = {
      lang: "hi",
      label: "Hindi",
      url: "https://cdn.example/hindi/720/index.m3u8",
    };

    expect(collapseVidrockSameAssetVersions([english, hindi])).toEqual([
      english,
      hindi,
    ]);
  });

  it("keeps the English row of a shared id, then a different file", () => {
    const english = {
      lang: "en",
      label: "English",
      url: hlsMpsUrl("img1.fcxmb.com", 720, 266),
    };
    const hindi = {
      lang: "hi",
      label: "Hindi",
      url: hlsMpsUrl("img1.hscow.com", 720, 287),
    };
    const other = {
      lang: "hi",
      label: "Hindi",
      url: "https://cdn.example/other.m3u8",
    };

    expect(collapseVidrockSameAssetVersions([english, hindi, other])).toEqual([
      english,
      other,
    ]);
  });

  it("returns nothing for a single row", () => {
    expect(
      collapseVidrockSameAssetVersions([
        {
          lang: "en",
          label: "English",
          url: "https://cdn.example/english.m3u8",
        },
      ]),
    ).toEqual([]);
  });

  it("returns nothing for an empty list", () => {
    expect(collapseVidrockSameAssetVersions([])).toEqual([]);
  });
});
