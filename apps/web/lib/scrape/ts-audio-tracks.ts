export type TsAudioTrack = {
  pid: number;
  /** ISO-639-2 from descriptor 0x0A, lowercased, or null when the descriptor is absent. Never guess. */
  lang: string | null;
  streamType: number;
};

const TS_PACKET_SIZE = 188;

const AUDIO_STREAM_TYPES = new Set<number>([
  0x0f, 0xcf, 0x03, 0x04, 0x81, 0x87,
]);

const isAsciiLetter = (value: number): boolean =>
  (value >= 0x41 && value <= 0x5a) || (value >= 0x61 && value <= 0x7a);

const alignedOffset = (bytes: Uint8Array): number => {
  const last = bytes.length - TS_PACKET_SIZE * 2;
  for (let index = 0; index <= last; index += 1) {
    if (bytes[index] === 0x47 && bytes[index + TS_PACKET_SIZE] === 0x47) {
      return index;
    }
  }
  return -1;
};

const payloadStart = (packet: Uint8Array): number => {
  const adaptation = (packet[3] >> 4) & 0x3;
  if (adaptation !== 0b10 && adaptation !== 0b11) return 4;
  const start = 5 + packet[4];
  return start > TS_PACKET_SIZE ? -1 : start;
};

const tableStart = (packet: Uint8Array, payloadAt: number): number => {
  if (payloadAt < 0 || payloadAt >= TS_PACKET_SIZE) return -1;
  if ((packet[1] & 0x40) === 0) return payloadAt;
  const start = payloadAt + 1 + packet[payloadAt];
  return start >= TS_PACKET_SIZE ? -1 : start;
};

const readPmtPid = (packet: Uint8Array, tableAt: number): number | null => {
  if (tableAt < 0 || packet[tableAt] !== 0x00) return null;
  if (tableAt + 12 > TS_PACKET_SIZE) return null;
  const sectionLength =
    ((packet[tableAt + 1] & 0x0f) << 8) | packet[tableAt + 2];
  const sectionEnd = tableAt + 3 + sectionLength;
  if (sectionEnd > TS_PACKET_SIZE || sectionEnd < tableAt + 12) return null;

  const entriesEnd = sectionEnd - 4;
  for (let index = tableAt + 8; index + 4 <= entriesEnd; index += 4) {
    const programNumber = (packet[index] << 8) | packet[index + 1];
    if (programNumber === 0) continue;
    return ((packet[index + 2] & 0x1f) << 8) | packet[index + 3];
  }
  return null;
};

const readDescriptorInfo = (
  packet: Uint8Array,
  start: number,
  end: number,
): { lang: string | null; dolby: boolean } => {
  let lang: string | null = null;
  let dolby = false;
  let index = start;
  while (index + 2 <= end) {
    const tag = packet[index];
    const length = packet[index + 1];
    const valueAt = index + 2;
    if (valueAt + length > end) break;
    if (tag === 0x6a || tag === 0x7a) dolby = true;
    if (tag === 0x0a && lang === null && length >= 3) {
      const first = packet[valueAt];
      const second = packet[valueAt + 1];
      const third = packet[valueAt + 2];
      if (
        isAsciiLetter(first) &&
        isAsciiLetter(second) &&
        isAsciiLetter(third)
      ) {
        lang = String.fromCharCode(first, second, third).toLowerCase();
      }
    }
    index = valueAt + length;
  }
  return { lang, dolby };
};

const readPmtAudio = (
  packet: Uint8Array,
  tableAt: number,
): TsAudioTrack[] | null => {
  if (tableAt < 0 || packet[tableAt] !== 0x02) return null;
  if (tableAt + 16 > TS_PACKET_SIZE) return null;
  const sectionLength =
    ((packet[tableAt + 1] & 0x0f) << 8) | packet[tableAt + 2];
  const sectionEnd = tableAt + 3 + sectionLength;
  if (sectionEnd > TS_PACKET_SIZE || sectionEnd < tableAt + 16) return null;

  const programInfoLength =
    ((packet[tableAt + 10] & 0x0f) << 8) | packet[tableAt + 11];
  let index = tableAt + 12 + programInfoLength;
  const entriesEnd = sectionEnd - 4;
  if (index > entriesEnd) return [];

  const tracks: TsAudioTrack[] = [];
  while (index + 5 <= entriesEnd) {
    const streamType = packet[index];
    const pid = ((packet[index + 1] & 0x1f) << 8) | packet[index + 2];
    const infoLength = ((packet[index + 3] & 0x0f) << 8) | packet[index + 4];
    const descriptorsAt = index + 5;
    const descriptorsEnd = descriptorsAt + infoLength;
    if (descriptorsEnd > entriesEnd) break;
    const described = readDescriptorInfo(packet, descriptorsAt, descriptorsEnd);
    if (
      AUDIO_STREAM_TYPES.has(streamType) ||
      (streamType === 0x06 && described.dolby)
    ) {
      tracks.push({ pid, lang: described.lang, streamType });
    }
    index = descriptorsEnd;
  }
  return tracks;
};

const eachPacket = (
  bytes: Uint8Array,
  aligned: number,
  visit: (packet: Uint8Array) => boolean,
): void => {
  for (
    let start = aligned;
    start + TS_PACKET_SIZE <= bytes.length;
    start += TS_PACKET_SIZE
  ) {
    if (bytes[start] !== 0x47) continue;
    if (visit(bytes.subarray(start, start + TS_PACKET_SIZE))) return;
  }
};

const packetPid = (packet: Uint8Array): number =>
  ((packet[1] & 0x1f) << 8) | packet[2];

export const readTsAudioTracks = (bytes: Uint8Array): TsAudioTrack[] => {
  if (bytes.length < TS_PACKET_SIZE * 2) return [];
  const aligned = alignedOffset(bytes);
  if (aligned < 0) return [];

  let pmtPid: number | null = null;
  eachPacket(bytes, aligned, (packet) => {
    if (packetPid(packet) !== 0) return false;
    const found = readPmtPid(packet, tableStart(packet, payloadStart(packet)));
    if (found === null) return false;
    pmtPid = found;
    return true;
  });
  if (pmtPid === null) return [];

  let tracks: TsAudioTrack[] | null = null;
  eachPacket(bytes, aligned, (packet) => {
    if (packetPid(packet) !== pmtPid) return false;
    const parsed = readPmtAudio(
      packet,
      tableStart(packet, payloadStart(packet)),
    );
    if (!parsed) return false;
    tracks = parsed;
    return true;
  });
  return tracks ?? [];
};
