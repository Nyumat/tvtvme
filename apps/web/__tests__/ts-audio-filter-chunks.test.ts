import { describe, expect, it } from "vitest";

import { buildMultiAudioTs } from "@/lib/scrape/ts-audio-fixture";
import { createTsAudioPidFilter } from "@/lib/scrape/ts-audio-rewrite";
import { readTsAudioTracks } from "@/lib/scrape/ts-audio-tracks";

const TS_PACKET_SIZE = 188;

const concatBytes = (parts: Uint8Array[]): Uint8Array => {
  const length = parts.reduce((total, part) => total + part.length, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

const copyOf = (bytes: Uint8Array, start: number, end?: number): Uint8Array =>
  new Uint8Array(bytes.subarray(start, end));

// hls.js onProgress hands the loader arbitrary slices, not whole packets.
const rewriteInChunks = (chunks: Uint8Array[]): Uint8Array => {
  const filter = createTsAudioPidFilter(0x104);
  const parts = chunks.map((chunk) => filter.push(chunk));
  parts.push(filter.flush());
  return concatBytes(parts);
};

const firstAudioPid = (bytes: Uint8Array) => readTsAudioTracks(bytes)[0]?.pid;

describe("createTsAudioPidFilter", () => {
  const segment = buildMultiAudioTs();

  const oneShot = () => rewriteInChunks([copyOf(segment, 0)]);

  it("rewrites a segment pushed as one chunk", () => {
    expect(firstAudioPid(oneShot())).toBe(0x104);
  });

  it("matches the one-shot rewrite when pushed one byte at a time", () => {
    const expected = oneShot();
    const chunks: Uint8Array[] = [];
    for (let index = 0; index < segment.length; index += 1) {
      chunks.push(copyOf(segment, index, index + 1));
    }
    const output = rewriteInChunks(chunks);

    expect(output.length).toBe(expected.length);
    expect(Buffer.from(output).equals(Buffer.from(expected))).toBe(true);
    expect(firstAudioPid(output)).toBe(0x104);
    expect(output.length % TS_PACKET_SIZE).toBe(0);
  });

  it("reassembles a split in the middle of the first packet", () => {
    const output = rewriteInChunks([
      copyOf(segment, 0, 100),
      copyOf(segment, 100),
    ]);
    expect(firstAudioPid(output)).toBe(0x104);
  });

  it("drops no bytes when a chunk ends on a packet boundary", () => {
    const output = rewriteInChunks([
      copyOf(segment, 0, TS_PACKET_SIZE),
      copyOf(segment, TS_PACKET_SIZE),
    ]);
    expect(output.length).toBe(oneShot().length);
  });

  it("nulls other audio PIDs that arrive after the PMT chunk", () => {
    const head = copyOf(segment, 0, TS_PACKET_SIZE * 3);
    const tail = copyOf(segment, TS_PACKET_SIZE * 3);
    const output = rewriteInChunks([head, tail]);
    const pids = new Set<number>();
    for (let offset = 0; offset < output.length; offset += TS_PACKET_SIZE) {
      const high = output[offset + 1] ?? 0;
      const low = output[offset + 2] ?? 0;
      pids.add(((high & 0x1f) << 8) | low);
    }
    expect(readTsAudioTracks(output).map((track) => track.pid)).toEqual([
      0x104,
    ]);
    expect(pids.has(0x101)).toBe(false);
    expect(pids.has(0x104)).toBe(true);
  });

  it("returns an empty buffer when flushed before any push", () => {
    expect(createTsAudioPidFilter(0x104).flush().length).toBe(0);
  });
});
