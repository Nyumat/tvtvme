import Hls, { LoadStats, M3U8Parser } from "hls.js";
import { expect, it, vi } from "vitest";
import {
  preferBingrEnglishAudio,
  scrapePlaybackPrefersEnglishAudio,
} from "@/lib/scrape/hls-quality";

const tracksFromMaster = (audio: string) => {
  const body = `#EXTM3U\n${audio}\n#EXT-X-STREAM-INF:BANDWIDTH=4000000,RESOLUTION=1920x1080,AUDIO="audio"\n1080.m3u8\n#EXT-X-STREAM-INF:BANDWIDTH=1000000,RESOLUTION=1280x720,AUDIO="audio"\n720.m3u8`;
  const base = "https://example.test/master.m3u8";
  return (
    M3U8Parser.parseMasterPlaylistMedia(
      body,
      base,
      M3U8Parser.parseMasterPlaylist(body, base),
    ).AUDIO ?? []
  );
};

it.each(["en", "eng", "en-US", "und"])(
  "selects later English (%s) across level/group switches",
  (lang) => {
    const tracks = tracksFromMaster(
      `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="es",DEFAULT=YES,AUTOSELECT=YES,URI="es.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="${lang}",DEFAULT=NO,AUTOSELECT=YES,URI="en.m3u8"`,
    );
    const hls = new Hls({ autoStartLoad: false });
    const trackList = vi
      .spyOn(hls, "audioTracks", "get")
      .mockReturnValue(tracks);
    let selected = 0;
    vi.spyOn(hls, "audioTrack", "get").mockImplementation(() => selected);
    vi.spyOn(hls, "audioTrack", "set").mockImplementation((index) => {
      selected = index;
    });
    preferBingrEnglishAudio(hls);
    hls.trigger(Hls.Events.MANIFEST_PARSED, {
      levels: [],
      audioTracks: tracks,
      subtitleTracks: [],
      firstLevel: 0,
      stats: new LoadStats(),
      sessionData: null,
      sessionKeys: null,
      audio: true,
      video: true,
      altAudio: true,
    });
    expect(selected).toBe(1);
    selected = 0;
    hls.trigger(Hls.Events.LEVEL_SWITCHED, { level: 1 });
    expect(selected).toBe(1);
    const reordered = [...tracks].reverse();
    trackList.mockReturnValue(reordered);
    selected = 1;
    hls.trigger(Hls.Events.AUDIO_TRACKS_UPDATED, { audioTracks: reordered });
    expect(selected).toBe(0);
    hls.destroy();
  },
);

it("does not assign audioTrack when rendition urls contain nf_audio", () => {
  const tracks = tracksFromMaster(
    `#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="es",DEFAULT=YES,AUTOSELECT=YES,URI="es.m3u8?nf_audio=257"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="English",LANGUAGE="en",DEFAULT=NO,AUTOSELECT=YES,URI="en.m3u8?nf_audio=260"`,
  );
  const expectedUrls = [
    "https://example.test/es.m3u8?nf_audio=257",
    "https://example.test/en.m3u8?nf_audio=260",
  ];
  tracks.forEach((track, index) => {
    const expected = expectedUrls[index];
    if (expected && !track.url.includes("nf_audio=")) {
      track.url = expected;
    }
  });
  expect(tracks.map((track) => track.url)).toEqual(expectedUrls);
  const hls = new Hls({ autoStartLoad: false });
  vi.spyOn(hls, "audioTracks", "get").mockReturnValue(tracks);
  let selected = 0;
  vi.spyOn(hls, "audioTrack", "get").mockImplementation(() => selected);
  const setter = vi
    .spyOn(hls, "audioTrack", "set")
    .mockImplementation((index) => {
      selected = index;
    });
  preferBingrEnglishAudio(hls);
  hls.trigger(Hls.Events.MANIFEST_PARSED, {
    levels: [],
    audioTracks: tracks,
    subtitleTracks: [],
    firstLevel: 0,
    stats: new LoadStats(),
    sessionData: null,
    sessionKeys: null,
    audio: true,
    video: true,
    altAudio: true,
  });
  expect(setter).not.toHaveBeenCalled();
  expect(selected).toBe(0);
  selected = 0;
  hls.trigger(Hls.Events.LEVEL_SWITCHED, { level: 1 });
  expect(setter).not.toHaveBeenCalled();
  expect(selected).toBe(0);
  hls.destroy();
});

it.each([
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Audio",DEFAULT=YES,AUTOSELECT=YES,URI="audio.m3u8"',
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="Spanish",LANGUAGE="es",DEFAULT=YES,URI="es.m3u8"\n#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="audio",NAME="French",LANGUAGE="fr",URI="fr.m3u8"',
])("leaves single-track and non-English defaults alone", (audio) => {
  const hls = new Hls({ autoStartLoad: false });
  vi.spyOn(hls, "audioTracks", "get").mockReturnValue(tracksFromMaster(audio));
  const setter = vi.spyOn(hls, "audioTrack", "set");
  preferBingrEnglishAudio(hls);
  hls.trigger(Hls.Events.LEVEL_SWITCHED, { level: 1 });
  expect(setter).not.toHaveBeenCalled();
  hls.destroy();
});

it("prefers English unless a spoken language was already chosen", () => {
  expect(scrapePlaybackPrefersEnglishAudio()).toBe(true);
  expect(scrapePlaybackPrefersEnglishAudio(undefined, "en")).toBe(true);
  expect(scrapePlaybackPrefersEnglishAudio("eng")).toBe(true);
  expect(scrapePlaybackPrefersEnglishAudio("ja")).toBe(false);
  expect(scrapePlaybackPrefersEnglishAudio(undefined, "hin")).toBe(false);
});
