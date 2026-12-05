import { describe, expect, it } from "vitest";

import {
  fillProgramsByUniqueName,
  mergeLiveChannelGuides,
  buildLiveChannelsResponse,
} from "@/lib/live/guide-utils";
import { parsePlaylistGuideUrls } from "@/lib/live/open-playlists";
import { parseXmltv, parseXmltvTime } from "@/lib/live/xmltv";
import type { LiveChannel, LiveProgram } from "@/lib/live/types";

const NOW = Date.parse("2026-10-25T10:30:00Z");

const channel = (
  name: string,
  programs?: LiveProgram[],
  id = name,
): LiveChannel => ({
  id,
  name,
  category: "entertainment",
  categoryName: "Entertainment",
  country: "US",
  logoUrl: null,
  playUrl: "/play",
  sourceUrl: `https://example.com/${id}.m3u8`,
  sourceHost: "example.com",
  availability: "ready",
  unavailableReason: null,
  kind: "channel",
  startsAt: null,
  label: null,
  searchText: name.toLowerCase(),
  ...(programs ? { programs } : {}),
});

const program = (
  title: string,
  startsAt: string,
  endsAt: string,
): LiveProgram => ({
  id: title,
  title,
  startsAt,
  endsAt,
  episodeTitle: null,
  description: null,
});

const guideXml = `<?xml version="1.0" encoding="UTF-8"?>
<tv>
  <channel id="400000096"><display-name>A&amp;E Crime 360</display-name></channel>
  <channel id="cnn"><display-name>CNN HD</display-name></channel>
  <channel id="cnn-2"><display-name>CNN</display-name></channel>
  <programme start="20261025100000 +0000" stop="20261025110000 +0000" channel="400000096">
    <title>Cold Case</title>
    <sub-title>Episode One</sub-title>
    <desc>A &amp; E case file</desc>
  </programme>
  <programme start="20201025100000 +0000" stop="20201025110000 +0000" channel="400000096">
    <title>Too old</title>
  </programme>
  <programme start="20261025120000 -0500" stop="20261025130000 -0500" channel="cnn">
    <title>CNN Newsroom</title>
  </programme>
  <programme start="20261025100000 +0000" stop="20261025113000 +0000" channel="400000096">
    <title>Cold Case</title>
  </programme>
  <programme start="20261025120000 +0000" stop="20261025130000 +0000" channel="cnn-2">
    <title>Other CNN</title>
  </programme>
  <programme start="20261025140000 +0000" stop="20261025150000 +0000" channel="618762">
    <title>Plain</title>
  </programme>
  <programme start="20261025140000 +0000" stop="20261025150000 +0000" channel="618762">
    <title>Plain</title>
    <sub-title>Director's cut</sub-title>
  </programme>
</tv>`;

describe("xmltv guides", () => {
  it("parses XMLTV times with offsets", () => {
    expect(parseXmltvTime("20261025120000 -0500")).toBe(
      Date.parse("2026-10-25T17:00:00Z"),
    );
    expect(parseXmltvTime("20261025103000 +0000")).toBe(NOW);
  });

  it("keeps programmes inside the guide horizon and decodes titles", () => {
    const guide = parseXmltv(guideXml, NOW);
    const programs = guide.byId.get("400000096");
    expect(programs).toHaveLength(1);
    expect(programs?.[0]).toMatchObject({
      title: "Cold Case",
      episodeTitle: "Episode One",
      description: "A & E case file",
      startsAt: "2026-10-25T10:00:00.000Z",
      endsAt: "2026-10-25T11:00:00.000Z",
    });
    expect(guide.byName.get("a e crime 360")).toBe(programs);
    expect(guide.byName.has("cnn")).toBe(false);
    expect(guide.byId.get("cnn")?.[0]?.startsAt).toBe(
      "2026-10-25T17:00:00.000Z",
    );
    expect(guide.byId.get("618762")).toHaveLength(1);
    expect(guide.byId.get("618762")?.[0]?.episodeTitle).toBe("Director's cut");
    expect(guide.byId.get("618762")?.[0]?.id).toBe(
      `618762-${NOW + 3.5 * 60 * 60_000}`,
    );
  });

  it("reads a single playlist guide url and ignores country bundles", () => {
    expect(
      parsePlaylistGuideUrls(
        '#EXTM3U url-tvg="https://example.com/guide.xml.gz"\n#EXTINF:-1,Test\n',
      ),
    ).toEqual(["https://example.com/guide.xml.gz"]);
    expect(
      parsePlaylistGuideUrls(
        '#EXTM3U x-tvg-url="https://example.com/a.xml, https://example.com/b.xml.gz, https://example.com/c.xml"\n',
      ),
    ).toEqual([]);
  });

  it("copies a schedule onto the same channel name when only one listing exists", () => {
    const listed = program(
      "Cold Case",
      "2026-10-25T10:00:00.000Z",
      "2026-10-25T11:00:00.000Z",
    );
    const filled = fillProgramsByUniqueName([
      channel("A&E Crime 360", [listed], "tubi"),
      channel("A&E Crime 360 (1080p)", undefined, "iptv"),
      channel(
        "CNN",
        [
          program(
            "One",
            "2026-10-25T10:00:00.000Z",
            "2026-10-25T11:00:00.000Z",
          ),
        ],
        "a",
      ),
      channel(
        "CNN HD",
        [
          program(
            "Two",
            "2026-10-25T12:00:00.000Z",
            "2026-10-25T13:00:00.000Z",
          ),
        ],
        "b",
      ),
      channel("CNN (720p)", undefined, "c"),
    ]);
    expect(filled[1]?.programs?.[0]?.title).toBe("Cold Case");
    expect(filled[4]?.programs).toBeUndefined();
  });

  it("fills matching names when two guide responses are merged", () => {
    const listed = program(
      "Cold Case",
      "2026-10-25T10:00:00.000Z",
      "2026-10-25T11:00:00.000Z",
    );
    const merged = mergeLiveChannelGuides(
      buildLiveChannelsResponse([
        channel("A&E Crime 360 (1080p)", undefined, "iptv"),
      ]),
      buildLiveChannelsResponse([channel("A&E Crime 360", [listed], "tubi")]),
    );
    expect(merged.channels).toHaveLength(2);
    expect(
      merged.channels.find((item) => item.id === "iptv")?.programs?.[0]?.title,
    ).toBe("Cold Case");
  });
});
