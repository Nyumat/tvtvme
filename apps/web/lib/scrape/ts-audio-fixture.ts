import { mpegTsCrc32 } from "@/lib/scrape/mpeg-ts-crc";

const TS_PACKET_SIZE = 188;
const TS_HEADER_SIZE = 4;
const PSI_POINTER_SIZE = 1;
const CRC_SIZE = 4;
const PAT_PID = 0x0000;
const PMT_PID = 0x1000;
const VIDEO_STREAM_TYPE = 0x1b;
const AUDIO_STREAM_TYPE = 0x0f;
const ISO_639_LANGUAGE_TAG = 0x0a;
const DEFAULT_VIDEO_PID = 0x100;
const DEFAULT_AUDIO_PIDS = [0x101, 0x102, 0x103, 0x104] as const;
const DEFAULT_LANGS = ["hin", "tam", "tel", "eng"] as const;
/** Longer than the bytes that follow section_length in one TS packet. */
const OVERSIZED_SECTION_LENGTH = 0x01ff;

const PSI_PAYLOAD_CAPACITY = TS_PACKET_SIZE - TS_HEADER_SIZE - PSI_POINTER_SIZE;

const appendCrc = (section: number[]): void => {
  const crc = mpegTsCrc32(Uint8Array.from(section));
  section.push(
    (crc >>> 24) & 0xff,
    (crc >>> 16) & 0xff,
    (crc >>> 8) & 0xff,
    crc & 0xff,
  );
};

const writeSectionLength = (section: number[], length: number): void => {
  section[1] = 0xb0 | ((length >> 8) & 0x0f);
  section[2] = length & 0xff;
};

const languageDescriptor = (lang: string): number[] => {
  const code = [0x20, 0x20, 0x20];
  const count = Math.min(3, lang.length);
  for (let index = 0; index < count; index += 1) {
    code[index] = lang.charCodeAt(index) & 0xff;
  }
  return [
    ISO_639_LANGUAGE_TAG,
    0x04,
    code[0] ?? 0x20,
    code[1] ?? 0x20,
    code[2] ?? 0x20,
    0x00,
  ];
};

const pushElementaryStream = (
  section: number[],
  streamType: number,
  pid: number,
  descriptor: number[],
): void => {
  section.push(streamType & 0xff);
  section.push(0xe0 | ((pid >> 8) & 0x1f), pid & 0xff);
  section.push(
    0xf0 | ((descriptor.length >> 8) & 0x0f),
    descriptor.length & 0xff,
  );
  for (const byte of descriptor) {
    section.push(byte & 0xff);
  }
};

const buildPatSection = (): Uint8Array => {
  const section = [
    0x00,
    0x00,
    0x00,
    0x00,
    0x01,
    0xc1,
    0x00,
    0x00,
    0x00,
    0x01,
    0xe0 | ((PMT_PID >> 8) & 0x1f),
    PMT_PID & 0xff,
  ];
  writeSectionLength(section, section.length - 3 + CRC_SIZE);
  appendCrc(section);
  return Uint8Array.from(section);
};

const buildPmtSection = (
  videoPid: number,
  audioPids: readonly number[],
  langs: readonly (string | null)[],
  splitPmt: boolean,
): Uint8Array => {
  const section = [
    0x02,
    0x00,
    0x00,
    0x00,
    0x01,
    0xc1,
    0x00,
    0x00,
    0xe0 | ((videoPid >> 8) & 0x1f),
    videoPid & 0xff,
    0xf0,
    0x00,
  ];

  pushElementaryStream(section, VIDEO_STREAM_TYPE, videoPid, []);
  for (let index = 0; index < audioPids.length; index += 1) {
    const pid = audioPids[index];
    if (pid == null) {
      continue;
    }
    const lang = index < langs.length ? langs[index] : null;
    const descriptor = lang == null ? [] : languageDescriptor(lang);
    pushElementaryStream(section, AUDIO_STREAM_TYPE, pid, descriptor);
  }

  writeSectionLength(section, section.length - 3 + CRC_SIZE);
  appendCrc(section);
  if (splitPmt) {
    writeSectionLength(section, OVERSIZED_SECTION_LENGTH);
  }
  return Uint8Array.from(section);
};

const writePacketHeader = (
  packet: Uint8Array,
  pid: number,
  payloadUnitStart: boolean,
  continuity: number,
): void => {
  packet[0] = 0x47;
  packet[1] = (payloadUnitStart ? 0x40 : 0x00) | ((pid >> 8) & 0x1f);
  packet[2] = pid & 0xff;
  packet[3] = 0x10 | (continuity & 0x0f);
};

const writePsiPacket = (
  pid: number,
  continuity: number,
  section: Uint8Array,
): Uint8Array => {
  if (section.length > PSI_PAYLOAD_CAPACITY) {
    throw new Error("MPEG-TS section does not fit in one packet");
  }
  const packet = new Uint8Array(TS_PACKET_SIZE);
  packet.fill(0xff);
  writePacketHeader(packet, pid, true, continuity);
  packet[TS_HEADER_SIZE] = 0x00;
  packet.set(section, TS_HEADER_SIZE + PSI_POINTER_SIZE);
  return packet;
};

const writePayloadPacket = (pid: number, continuity: number): Uint8Array => {
  const packet = new Uint8Array(TS_PACKET_SIZE);
  writePacketHeader(packet, pid, true, continuity);
  return packet;
};

const takeContinuity = (counters: Map<number, number>, pid: number): number => {
  const current = counters.get(pid) ?? 0;
  counters.set(pid, (current + 1) & 0x0f);
  return current;
};

export const buildMultiAudioTs = (options?: {
  audioPids?: number[];
  langs?: (string | null)[];
  videoPid?: number;
  /**
   * When true, section_length is larger than the remaining PMT payload and
   * no continuation packet is written, so a rewriter that requires the
   * section to fit leaves the PMT alone.
   */
  splitPmt?: boolean;
}): Uint8Array => {
  const videoPid = options?.videoPid ?? DEFAULT_VIDEO_PID;
  const audioPids = options?.audioPids ?? DEFAULT_AUDIO_PIDS;
  const langs = options?.langs ?? DEFAULT_LANGS;
  const splitPmt = options?.splitPmt === true;
  const counters = new Map<number, number>();
  const packets = [
    writePsiPacket(
      PAT_PID,
      takeContinuity(counters, PAT_PID),
      buildPatSection(),
    ),
    writePsiPacket(
      PMT_PID,
      takeContinuity(counters, PMT_PID),
      buildPmtSection(videoPid, audioPids, langs, splitPmt),
    ),
    writePayloadPacket(videoPid, takeContinuity(counters, videoPid)),
  ];

  for (const pid of audioPids) {
    packets.push(writePayloadPacket(pid, takeContinuity(counters, pid)));
  }

  const output = new Uint8Array(packets.length * TS_PACKET_SIZE);
  for (let index = 0; index < packets.length; index += 1) {
    const packet = packets[index];
    if (packet) {
      output.set(packet, index * TS_PACKET_SIZE);
    }
  }
  return output;
};
