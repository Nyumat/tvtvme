import { describe, expect, it } from "vitest";

import { mpegTsCrc32 } from "@/lib/scrape/mpeg-ts-crc";
import { buildMultiAudioTs } from "@/lib/scrape/ts-audio-fixture";
import { rewriteTsAudioPid } from "@/lib/scrape/ts-audio-rewrite";
import { readTsAudioTracks } from "@/lib/scrape/ts-audio-tracks";

const TS_PACKET_SIZE = 188;

const ENGLISH_ONLY = [{ pid: 0x104, lang: "eng" }];
const HINDI_ONLY = [{ pid: 0x101, lang: "hin" }];

const packetPid = (bytes: Uint8Array, offset: number): number => {
  const high = bytes[offset + 1] ?? 0;
  const low = bytes[offset + 2] ?? 0;
  return ((high & 0x1f) << 8) | low;
};

const packetPids = (bytes: Uint8Array): number[] => {
  const pids: number[] = [];
  for (let offset = 0; offset < bytes.length; offset += TS_PACKET_SIZE) {
    pids.push(packetPid(bytes, offset));
  }
  return pids;
};

const audioOrder = (bytes: Uint8Array) =>
  readTsAudioTracks(bytes).map((track) => ({
    pid: track.pid,
    lang: track.lang,
  }));

const assertSyncBytes = (bytes: Uint8Array) => {
  expect(bytes.length % TS_PACKET_SIZE).toBe(0);
  expect(bytes.length).toBeGreaterThan(0);
  for (let offset = 0; offset < bytes.length; offset += TS_PACKET_SIZE) {
    expect(bytes[offset]).toBe(0x47);
  }
};

// section_length counts bytes after the length field, including the CRC.
// The hash starts at table_id and stops before those four CRC bytes.
const assertPmtCrc = (bytes: Uint8Array) => {
  const packetOffset = TS_PACKET_SIZE;
  expect(bytes[packetOffset]).toBe(0x47);
  expect(packetPid(bytes, packetOffset)).toBe(0x1000);

  const payload = bytes.subarray(
    packetOffset + 4,
    packetOffset + TS_PACKET_SIZE,
  );
  const pointer = payload[0] ?? 0;
  const section = payload.subarray(1 + pointer);
  expect(section[0]).toBe(0x02);

  const sectionLength = (((section[1] ?? 0) & 0x0f) << 8) | (section[2] ?? 0);
  const hashedLength = 3 + sectionLength - 4;
  expect(section.length).toBeGreaterThanOrEqual(hashedLength + 4);

  const hashed = section.subarray(0, hashedLength);
  const stored = new DataView(
    section.buffer,
    section.byteOffset + hashedLength,
    4,
  ).getUint32(0);
  expect(stored).toBe(mpegTsCrc32(hashed));
};

describe("rewriteTsAudioPid", () => {
  it("keeps the selected audio PID and nulls the other audio packets", () => {
    const bytes = buildMultiAudioTs();
    const rewritten = rewriteTsAudioPid(bytes, 0x104);

    expect(audioOrder(rewritten)).toEqual(ENGLISH_ONLY);
    expect(rewritten.length / TS_PACKET_SIZE).toBe(
      bytes.length / TS_PACKET_SIZE,
    );
    assertSyncBytes(rewritten);

    const pids = new Set(packetPids(rewritten));
    expect(pids.has(0x100)).toBe(true);
    expect(pids.has(0x104)).toBe(true);
    expect(pids.has(0x1fff)).toBe(true);
    expect(pids.has(0x101)).toBe(false);
    expect(pids.has(0x102)).toBe(false);
    expect(pids.has(0x103)).toBe(false);
    assertPmtCrc(rewritten);
  });

  it("returns the same bytes when the PID is not in the PMT", () => {
    const bytes = buildMultiAudioTs();
    const snapshot = Buffer.from(bytes);
    const unchanged = rewriteTsAudioPid(bytes, 0x999);
    expect(Buffer.from(unchanged).equals(snapshot)).toBe(true);
  });

  it("keeps only hindi when that PID is the selection", () => {
    const bytes = buildMultiAudioTs();
    const rewritten = rewriteTsAudioPid(bytes, 0x101);
    expect(audioOrder(rewritten)).toEqual(HINDI_ONLY);
    expect(new Set(packetPids(rewritten)).has(0x104)).toBe(false);
    assertPmtCrc(rewritten);
  });

  it("leaves a single audio elementary stream untouched", () => {
    const bytes = buildMultiAudioTs({ audioPids: [0x101], langs: ["hin"] });
    const snapshot = Buffer.from(bytes);
    const rewritten = rewriteTsAudioPid(bytes, 0x101);
    expect(Buffer.from(rewritten).equals(snapshot)).toBe(true);
  });
});
