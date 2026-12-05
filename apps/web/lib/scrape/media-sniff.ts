const BODY_SNIFF_LIMIT = 512;

export type SniffedProxiedBodyKind = "mpeg-ts" | "mp4" | "other";

const TS_PACKET_LENGTH = 188;
const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

/**
 * Some HLS CDNs prepend a 1×1 PNG and then MPEG-TS. Returns the TS offset,
 * or -1 when the buffer is a real image or not a transport stream.
 */
export const pngWrappedTransportStreamOffset = (bytes: Uint8Array): number => {
  if (bytes.length < PNG_SIGNATURE.length + 12 + TS_PACKET_LENGTH) {
    return -1;
  }
  for (let index = 0; index < PNG_SIGNATURE.length; index += 1) {
    if (bytes[index] !== PNG_SIGNATURE[index]) {
      return -1;
    }
  }

  let offset: number = PNG_SIGNATURE.length;
  while (offset + 12 <= bytes.length && offset < 256) {
    const length =
      ((bytes[offset]! << 24) |
        (bytes[offset + 1]! << 16) |
        (bytes[offset + 2]! << 8) |
        bytes[offset + 3]!) >>>
      0;
    if (length > 240) {
      return -1;
    }
    const type = String.fromCharCode(
      bytes[offset + 4]!,
      bytes[offset + 5]!,
      bytes[offset + 6]!,
      bytes[offset + 7]!,
    );
    const next = offset + 12 + length;
    if (next > bytes.length) {
      return -1;
    }
    if (type === "IEND") {
      if (
        bytes.length > next + TS_PACKET_LENGTH &&
        bytes[next] === 0x47 &&
        bytes[next + TS_PACKET_LENGTH] === 0x47
      ) {
        return next;
      }
      return -1;
    }
    offset = next;
  }

  return -1;
};

/** Drop a leading PNG decoy so the player receives MPEG-TS. Offset 0 replays the body unchanged. */
export const unwrapLeadingPngTransportStream = async (
  body: ReadableStream<Uint8Array>,
): Promise<{ stream: ReadableStream<Uint8Array>; offset: number }> => {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const head = new Uint8Array(BODY_SNIFF_LIMIT);

  try {
    while (total < BODY_SNIFF_LIMIT) {
      const { done, value } = await reader.read();
      if (done || !value) {
        break;
      }
      chunks.push(value);
      const count = Math.min(value.byteLength, BODY_SNIFF_LIMIT - total);
      head.set(value.subarray(0, count), total);
      total += count;
      if (pngWrappedTransportStreamOffset(head.subarray(0, total)) > 0) {
        break;
      }
      if (total >= PNG_SIGNATURE.length && head[0] !== PNG_SIGNATURE[0]) {
        break;
      }
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }

  const found = pngWrappedTransportStreamOffset(head.subarray(0, total));
  let remaining = found > 0 ? found : 0;

  const enqueue = (
    controller: ReadableStreamDefaultController<Uint8Array>,
    chunk: Uint8Array,
  ) => {
    if (remaining <= 0) {
      controller.enqueue(chunk);
      return;
    }
    if (chunk.byteLength <= remaining) {
      remaining -= chunk.byteLength;
      return;
    }
    controller.enqueue(chunk.subarray(remaining));
    remaining = 0;
  };

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        enqueue(controller, chunk);
      }
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done || !value) {
          controller.close();
          return;
        }
        enqueue(controller, value);
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  return { stream, offset: found > 0 ? found : 0 };
};

const bytesMatchAscii = (
  head: Uint8Array,
  offset: number,
  ascii: string,
): boolean => {
  if (head.length < offset + ascii.length) {
    return false;
  }
  for (let index = 0; index < ascii.length; index += 1) {
    if (head[offset + index] !== ascii.charCodeAt(index)) {
      return false;
    }
  }
  return true;
};

/**
 * Classify the leading bytes of a proxied upstream body. Binary media
 * (extension-less MPEG-TS / MP4) must never be decoded as playlist text —
 * decoding corrupts bytes via UTF-8 replacement characters (U+FFFD).
 */
export const classifyProxiedBodyHead = (
  head: Uint8Array,
): SniffedProxiedBodyKind => {
  // MPEG-TS: 0x47 sync byte at packet boundaries 0 and 188.
  if (
    head.length > TS_PACKET_LENGTH &&
    head[0] === 0x47 &&
    head[TS_PACKET_LENGTH] === 0x47
  ) {
    return "mpeg-ts";
  }

  // Standalone MP4 starts with ftyp; fragmented media often starts with
  // styp or moof and still must be streamed as bytes.
  if (
    bytesMatchAscii(head, 4, "ftyp") ||
    bytesMatchAscii(head, 4, "styp") ||
    bytesMatchAscii(head, 4, "moof")
  ) {
    return "mp4";
  }

  return "other";
};

/** True when the peeked bytes are an HLS playlist, including a leading BOM. */
export const headIsHlsPlaylist = (head: Uint8Array): boolean => {
  let offset = 0;
  if (head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf) {
    offset = 3;
  }
  while (
    offset < head.length &&
    (head[offset] === 0x0a || head[offset] === 0x0d || head[offset] === 0x20)
  ) {
    offset += 1;
  }
  const marker = "#EXTM3U";
  if (head.length < offset + marker.length) {
    return false;
  }
  for (let index = 0; index < marker.length; index += 1) {
    if (head[offset + index] !== marker.charCodeAt(index)) {
      return false;
    }
  }
  return true;
};

/**
 * Playlist and caption bodies are text. Binary keys and segments are not.
 * Decoding those as UTF-8 replaces bytes and breaks AES-128.
 */
export const headLooksTextual = (head: Uint8Array): boolean => {
  if (headIsHlsPlaylist(head)) {
    return true;
  }
  if (head.length === 0) {
    return false;
  }
  let textual = 0;
  const sample = Math.min(head.length, 64);
  for (let index = 0; index < sample; index += 1) {
    const byte = head[index] ?? 0;
    if (
      byte === 9 ||
      byte === 10 ||
      byte === 13 ||
      (byte >= 32 && byte < 127)
    ) {
      textual += 1;
    }
  }
  return textual / sample >= 0.9;
};

/**
 * Peek the first bytes of a body stream without losing the remainder:
 * returns the sniffed kind and a reattached stream that replays the peeked
 * head before the rest of the body.
 */
export const sniffUpstreamBody = async (
  body: ReadableStream<Uint8Array>,
  tsProbeBytes?: number,
): Promise<{
  kind: SniffedProxiedBodyKind;
  head: Uint8Array;
  stream: ReadableStream<Uint8Array>;
}> => {
  const reader = body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  const head = new Uint8Array(tsProbeBytes ?? BODY_SNIFF_LIMIT);
  let kind: SniffedProxiedBodyKind = "other";

  try {
    while (total < head.byteLength) {
      const { done, value } = await reader.read();
      if (done) {
        break;
      }
      chunks.push(value);
      const count = Math.min(value.byteLength, head.byteLength - total);
      head.set(value.subarray(0, count), total);
      total += count;
      kind = classifyProxiedBodyHead(head.subarray(0, total));
      if (kind === "mp4" || (kind === "mpeg-ts" && !tsProbeBytes)) break;
    }
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    throw error;
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
    },
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) {
          controller.close();
        } else {
          controller.enqueue(value);
        }
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });

  return { kind, head: head.slice(0, total), stream };
};

export type ByteRange = { start: number; end: number | null };

/**
 * Local slicing discards bytes from the start of a 200 body. Past this, a
 * mid-file seek would download the prefix before the player receives anything.
 */
export const LOCAL_RANGE_SLICE_MAX_START = 1024 * 1024;

export const ignoredRangeExceedsLocalSlice = (
  rangeHeader: string | null,
  upstreamStatus: number,
): boolean => {
  if (upstreamStatus !== 200) return false;
  const requested = parseByteRangeHeader(rangeHeader);
  return requested != null && requested.start > LOCAL_RANGE_SLICE_MAX_START;
};

export const parseByteRangeHeader = (
  rangeHeader: string | null,
): ByteRange | null => {
  if (!rangeHeader) {
    return null;
  }
  const match = rangeHeader.match(/^bytes=(\d+)-(\d*)$/);
  if (!match) {
    return null;
  }
  const start = Number(match[1]);
  const end = match[2] ? Number(match[2]) : null;
  if (
    !Number.isSafeInteger(start) ||
    (end !== null && (!Number.isSafeInteger(end) || end < start))
  ) {
    return null;
  }
  return { start, end };
};

/**
 * Serve a byte range from a stream when the upstream ignored the client's
 * Range request (200 full-body). Drops bytes outside [start, end] and stops
 * pulling (cancels the upstream) once the range is satisfied.
 */
export const sliceStreamToByteRange = (
  source: ReadableStream<Uint8Array>,
  start: number,
  endInclusive: number,
): ReadableStream<Uint8Array> => {
  const reader = source.getReader();
  let position = 0;
  let finished = false;

  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (finished) {
        controller.close();
        return;
      }
      try {
        for (;;) {
          const { done, value } = await reader.read();
          if (done) {
            finished = true;
            controller.close();
            return;
          }

          const chunkStart = position;
          const chunkEnd = position + value.byteLength;
          position = chunkEnd;

          const from = Math.max(start, chunkStart);
          const to = Math.min(endInclusive + 1, chunkEnd);
          if (to > from) {
            controller.enqueue(
              value.subarray(from - chunkStart, to - chunkStart),
            );
          }

          if (chunkEnd > endInclusive) {
            finished = true;
            await reader.cancel().catch(() => undefined);
            controller.close();
            return;
          }
          // Yield after delivering data so downstream demand bounds buffering.
          if (to > from) return;
        }
      } catch (error) {
        controller.error(error);
      }
    },
    cancel(reason) {
      return reader.cancel(reason);
    },
  });
};
