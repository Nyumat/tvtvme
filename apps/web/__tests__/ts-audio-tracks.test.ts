import { describe, expect, it } from "vitest";

import { buildMultiAudioTs } from "@/lib/scrape/ts-audio-fixture";
import { readTsAudioTracks } from "@/lib/scrape/ts-audio-tracks";

describe("readTsAudioTracks", () => {
  it("reads the default multi-audio fixture in PMT order without the video PID", () => {
    const tracks = readTsAudioTracks(buildMultiAudioTs());

    expect(tracks).toEqual([
      { pid: 0x101, lang: "hin", streamType: 0x0f },
      { pid: 0x102, lang: "tam", streamType: 0x0f },
      { pid: 0x103, lang: "tel", streamType: 0x0f },
      { pid: 0x104, lang: "eng", streamType: 0x0f },
    ]);
    expect(tracks.map((track) => track.pid)).not.toContain(0x100);
  });

  it("keeps a missing language as null instead of guessing one", () => {
    expect(
      readTsAudioTracks(
        buildMultiAudioTs({
          langs: [null, "eng"],
          audioPids: [0x101, 0x104],
        }),
      ),
    ).toEqual([
      { pid: 0x101, lang: null, streamType: 0x0f },
      { pid: 0x104, lang: "eng", streamType: 0x0f },
    ]);
  });

  it("returns no tracks for an empty or 10-byte buffer", () => {
    expect(readTsAudioTracks(new Uint8Array())).toEqual([]);
    expect(readTsAudioTracks(new Uint8Array(10))).toEqual([]);
  });

  it("returns no tracks when the sync byte is not a full 188-byte packet", () => {
    const bytes = new Uint8Array(187);
    bytes[0] = 0x47;
    expect(readTsAudioTracks(bytes)).toEqual([]);
  });
});
