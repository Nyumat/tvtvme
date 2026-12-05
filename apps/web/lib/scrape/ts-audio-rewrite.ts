import { mpegTsCrc32 } from "@/lib/scrape/mpeg-ts-crc";

const PACKET_SIZE = 188;

const AUDIO_STREAM_TYPES = new Set([0x0f, 0xcf, 0x03, 0x04, 0x81]);

export type TsAudioPidFilter = {
  push: (chunk: Uint8Array) => Uint8Array;
  flush: () => Uint8Array;
};

const concat = (left: Uint8Array, right: Uint8Array): Uint8Array => {
  if (left.length === 0) return right;
  if (right.length === 0) return left;
  const out = new Uint8Array(left.length + right.length);
  out.set(left, 0);
  out.set(right, left.length);
  return out;
};

const payloadStart = (packet: Uint8Array): number => {
  const adaptation = (packet[3]! >> 4) & 0x3;
  if (adaptation === 0b10 || adaptation === 0b11) {
    return 5 + packet[4]!;
  }
  return 4;
};

const sectionOffset = (packet: Uint8Array): number => {
  const payload = payloadStart(packet);
  if (payload >= packet.length || (packet[1]! & 0x40) === 0) return -1;
  return payload + 1 + packet[payload]!;
};

const hasAc3Descriptor = (
  section: Uint8Array,
  start: number,
  end: number,
): boolean => {
  let offset = start;
  while (offset + 2 <= end) {
    const tag = section[offset]!;
    const length = section[offset + 1]!;
    if (tag === 0x6a) return true;
    offset += 2 + length;
  }
  return false;
};

type EsEntry = { start: number; end: number; pid: number; audio: boolean };

const elementaryStreams = (
  section: Uint8Array,
  esStart: number,
  esEnd: number,
): EsEntry[] => {
  const entries: EsEntry[] = [];
  let offset = esStart;
  while (offset + 5 <= esEnd) {
    const streamType = section[offset]!;
    const pid = ((section[offset + 1]! & 0x1f) << 8) | section[offset + 2]!;
    const infoLength =
      ((section[offset + 3]! & 0x0f) << 8) | section[offset + 4]!;
    const end = offset + 5 + infoLength;
    if (end > esEnd) break;
    const audio =
      AUDIO_STREAM_TYPES.has(streamType) ||
      (streamType === 0x06 && hasAc3Descriptor(section, offset + 5, end));
    entries.push({ start: offset, end, pid, audio });
    offset = end;
  }
  return entries;
};

const NULL_PID = 0x1fff;

const packetPid = (packet: Uint8Array): number =>
  ((packet[1]! & 0x1f) << 8) | packet[2]!;

const writeNullPacket = (packet: Uint8Array): void => {
  packet.fill(0xff);
  packet[0] = 0x47;
  packet[1] = (NULL_PID >> 8) & 0xff;
  packet[2] = NULL_PID & 0xff;
  packet[3] = 0x10;
};

type KeptAudio = {
  section: Uint8Array;
  drop: number[];
};

/**
 * Leave the selected audio elementary stream and delete the others.
 * hls.js reads one AAC PID from the PMT and skips the ISO-639 descriptor,
 * and that demuxer runs in a worker with no language hook.
 */
const keepSelectedAudio = (
  section: Uint8Array,
  pid: number,
): KeptAudio | null => {
  if (section[0] !== 0x02 || section.length < 16) return null;
  const sectionLength = ((section[1]! & 0x0f) << 8) | section[2]!;
  const total = 3 + sectionLength;
  if (total > section.length || sectionLength < 13) return null;
  const esEnd = total - 4;
  const programInfoLength = ((section[10]! & 0x0f) << 8) | section[11]!;
  const esStart = 12 + programInfoLength;
  if (esStart > esEnd) return null;

  const entries = elementaryStreams(section, esStart, esEnd);
  const selected = entries.find((entry) => entry.audio && entry.pid === pid);
  if (!selected) return null;
  const drop = entries.filter((entry) => entry.audio && entry.pid !== pid);
  if (drop.length === 0)
    return { section: section.subarray(0, total), drop: [] };

  const removed = drop.reduce(
    (sum, entry) => sum + (entry.end - entry.start),
    0,
  );
  const newTotal = total - removed;
  const next = new Uint8Array(newTotal);
  next.set(section.subarray(0, esStart));
  let write = esStart;
  for (const entry of entries) {
    if (entry.audio && entry.pid !== pid) continue;
    next.set(section.subarray(entry.start, entry.end), write);
    write += entry.end - entry.start;
  }
  const tailStart =
    entries.length > 0 ? entries[entries.length - 1]!.end : esStart;
  if (tailStart < esEnd) {
    next.set(section.subarray(tailStart, esEnd), write);
    write += esEnd - tailStart;
  }
  if (write !== newTotal - 4) return null;

  const newSectionLength = newTotal - 3;
  next[1] = (next[1]! & 0xf0) | ((newSectionLength >> 8) & 0x0f);
  next[2] = newSectionLength & 0xff;
  const crc = mpegTsCrc32(next.subarray(0, write));
  next[write] = (crc >>> 24) & 0xff;
  next[write + 1] = (crc >>> 16) & 0xff;
  next[write + 2] = (crc >>> 8) & 0xff;
  next[write + 3] = crc & 0xff;
  return { section: next, drop: drop.map((entry) => entry.pid) };
};

const rewritePmtPacket = (
  packet: Uint8Array,
  pid: number,
): { packet: Uint8Array; drop: number[] } | null => {
  const at = sectionOffset(packet);
  if (at < 0 || at >= packet.length || packet[at] !== 0x02) return null;
  const sectionLength = ((packet[at + 1]! & 0x0f) << 8) | packet[at + 2]!;
  const total = 3 + sectionLength;
  if (at + total > packet.length) return null;
  const kept = keepSelectedAudio(packet.subarray(at, at + total), pid);
  if (!kept) return null;
  if (kept.drop.length === 0) return { packet, drop: [] };
  const copy = packet.slice();
  copy.set(kept.section, at);
  copy.fill(0xff, at + kept.section.length, at + total);
  return { packet: copy, drop: kept.drop };
};

const applyAudioSelection = (
  aligned: Uint8Array,
  pid: number,
  knownDrop: Set<number> | null,
): { bytes: Uint8Array; drop: Set<number> | null } => {
  if (aligned.length < PACKET_SIZE || pid < 1 || pid > 8191) {
    return { bytes: aligned.slice(), drop: knownDrop };
  }
  const out = new Uint8Array(aligned.length);
  out.set(aligned);
  let drop = knownDrop;
  const packets = aligned.length / PACKET_SIZE;
  for (let index = 0; index < packets; index += 1) {
    const start = index * PACKET_SIZE;
    if (out[start] !== 0x47) continue;
    const view = out.subarray(start, start + PACKET_SIZE);
    const rewritten = rewritePmtPacket(view, pid);
    if (!rewritten) continue;
    if (rewritten.packet !== view) out.set(rewritten.packet, start);
    drop = new Set(rewritten.drop);
  }
  if (drop && drop.size > 0) {
    for (let index = 0; index < packets; index += 1) {
      const start = index * PACKET_SIZE;
      if (out[start] !== 0x47) continue;
      const view = out.subarray(start, start + PACKET_SIZE);
      if (!drop.has(packetPid(view))) continue;
      writeNullPacket(view);
    }
  }
  return { bytes: out, drop };
};

export const rewriteTsAudioPid = (bytes: Uint8Array, pid: number): Uint8Array =>
  applyAudioSelection(bytes, pid, null).bytes;

export const createTsAudioPidFilter = (pid: number): TsAudioPidFilter => {
  let pending = new Uint8Array(0);
  let drop: Set<number> | null = null;

  const push = (chunk: Uint8Array): Uint8Array => {
    const merged = concat(pending, chunk);
    const packets = Math.floor(merged.length / PACKET_SIZE);
    const complete = packets * PACKET_SIZE;
    pending = merged.slice(complete);
    if (complete === 0) return new Uint8Array(0);
    const applied = applyAudioSelection(
      merged.subarray(0, complete),
      pid,
      drop,
    );
    drop = applied.drop;
    return applied.bytes;
  };

  return {
    push,
    flush: () => {
      pending = new Uint8Array(0);
      return new Uint8Array(0);
    },
  };
};
