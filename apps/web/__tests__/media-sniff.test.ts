import { describe, expect, it } from "vitest";

import {
  classifyProxiedBodyHead,
  ignoredRangeExceedsLocalSlice,
  LOCAL_RANGE_SLICE_MAX_START,
  parseByteRangeHeader,
  headIsHlsPlaylist,
  headLooksTextual,
  pngWrappedTransportStreamOffset,
  sliceStreamToByteRange,
  sniffUpstreamBody,
  unwrapLeadingPngTransportStream,
} from "@/lib/scrape/media-sniff";

const streamFromChunks = (chunks: Uint8Array[]) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) {
        controller.enqueue(chunk);
      }
      controller.close();
    },
  });

const tsPacket = (index: number): Uint8Array => {
  const packet = new Uint8Array(188);
  packet[0] = 0x47;
  packet[1] = 0x40;
  packet[2] = 0x00;
  packet[3] = 0x30 + (index % 8);
  packet.fill(0xff, 4);
  return packet;
};

/** 67-byte 1×1 PNG prefix, then two MPEG-TS packets. */
const pngWrappedTransportStream = (): Uint8Array => {
  const png = new Uint8Array(67);
  png.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a], 0);
  png[11] = 13;
  png.set([0x49, 0x48, 0x44, 0x52], 12);
  png[36] = 10;
  png.set([0x74, 0x45, 0x58, 0x74], 37);
  png.set([0x49, 0x45, 0x4e, 0x44], 59);
  const bytes = new Uint8Array(67 + 188 * 2);
  bytes.set(png, 0);
  bytes.set(tsPacket(0), 67);
  bytes.set(tsPacket(1), 67 + 188);
  return bytes;
};

describe("media-sniff", () => {
  it("classifies MPEG-TS by dual sync bytes", () => {
    const head = new Uint8Array(512);
    head.set(tsPacket(0), 0);
    head.set(tsPacket(1), 188);
    expect(classifyProxiedBodyHead(head)).toBe("mpeg-ts");
  });

  it("does not classify short text starting with 0x47 as MPEG-TS", () => {
    const head = new Uint8Array(64);
    head[0] = 0x47; // "G"
    expect(classifyProxiedBodyHead(head)).toBe("other");
  });

  it("classifies MP4 by ftyp box", () => {
    const head = new Uint8Array([
      0x00, 0x00, 0x00, 0x1c, 0x66, 0x74, 0x79, 0x70, 0x6d, 0x70, 0x34, 0x32,
    ]);
    expect(classifyProxiedBodyHead(head)).toBe("mp4");
  });

  it("classifies fragmented MP4 segments before text decoding", () => {
    for (const box of ["styp", "moof"]) {
      const head = new Uint8Array(16);
      head[3] = 16;
      head.set(new TextEncoder().encode(box), 4);
      expect(classifyProxiedBodyHead(head)).toBe("mp4");
    }
  });

  it("keeps binary keys out of the text decoder", () => {
    expect(
      headLooksTextual(new TextEncoder().encode("#EXTM3U\n#EXTINF:6,\n")),
    ).toBe(true);
    expect(
      headLooksTextual(
        new Uint8Array([0x00, 0x11, 0x22, 0x98, 0xff, 0xfe, 0x80, 0x7f]),
      ),
    ).toBe(false);
  });

  it("recognizes an HLS playlist head", () => {
    expect(headIsHlsPlaylist(new TextEncoder().encode("#EXTM3U\n"))).toBe(true);
    expect(
      headIsHlsPlaylist(
        new Uint8Array([
          0xef, 0xbb, 0xbf, 0x23, 0x45, 0x58, 0x54, 0x4d, 0x33, 0x55,
        ]),
      ),
    ).toBe(true);
    expect(headIsHlsPlaylist(tsPacket(0))).toBe(false);
  });

  it("finds MPEG-TS after a 67-byte PNG prefix", () => {
    const bytes = pngWrappedTransportStream();
    expect(pngWrappedTransportStreamOffset(bytes)).toBe(67);
    expect(
      pngWrappedTransportStreamOffset(
        new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
      ),
    ).toBe(-1);
  });

  it("strips a leading PNG and replays the transport stream", async () => {
    const bytes = pngWrappedTransportStream();
    const tail = tsPacket(2);
    const body = streamFromChunks([
      bytes.subarray(0, 20),
      bytes.subarray(20, 80),
      bytes.subarray(80),
      tail,
    ]);

    const unwrapped = await unwrapLeadingPngTransportStream(body);
    expect(unwrapped.offset).toBe(67);

    const out = new Uint8Array(
      await new Response(unwrapped.stream).arrayBuffer(),
    );
    expect(out.byteLength).toBe(bytes.byteLength - 67 + tail.byteLength);
    expect(out[0]).toBe(0x47);
    expect(out[188]).toBe(0x47);
    expect(out[out.byteLength - 188]).toBe(0x47);
  });

  it("leaves a real PNG unchanged", async () => {
    const png = new Uint8Array([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3,
    ]);
    const unwrapped = await unwrapLeadingPngTransportStream(
      streamFromChunks([png]),
    );
    expect(unwrapped.offset).toBe(0);
    const out = new Uint8Array(
      await new Response(unwrapped.stream).arrayBuffer(),
    );
    expect(Array.from(out)).toEqual(Array.from(png));
  });

  it("classifies HLS playlist text as other", () => {
    const head = new TextEncoder().encode("#EXTM3U\n#EXT-X-VERSION:3\n");
    expect(classifyProxiedBodyHead(head)).toBe("other");
  });

  it("reattaches sniffed head to the rest of the stream", async () => {
    const head = new Uint8Array(1024);
    head.set(tsPacket(0), 0);
    head.set(tsPacket(1), 188);
    head.set(tsPacket(2), 376);
    head.set(tsPacket(3), 564);
    const tail = tsPacket(3);
    const body = streamFromChunks([head, tail]);

    const sniff = await sniffUpstreamBody(body);
    expect(sniff.kind).toBe("mpeg-ts");

    const bytes = new Uint8Array(
      await new Response(sniff.stream).arrayBuffer(),
    );
    expect(bytes.byteLength).toBe(head.byteLength + tail.byteLength);
    expect(bytes[0]).toBe(0x47);
    expect(bytes[188]).toBe(0x47);
    expect(bytes[head.byteLength]).toBe(0x47);
  });

  it("parses byte range headers", () => {
    expect(parseByteRangeHeader("bytes=0-2047")).toEqual({
      start: 0,
      end: 2047,
    });
    expect(parseByteRangeHeader("bytes=1024-")).toEqual({
      start: 1024,
      end: null,
    });
    expect(parseByteRangeHeader(null)).toBeNull();
    expect(parseByteRangeHeader("items=0-1")).toBeNull();
    expect(parseByteRangeHeader("bytes=9007199254740992-")).toBeNull();
    expect(parseByteRangeHeader("bytes=0-9007199254740992")).toBeNull();
  });

  it("refuses to slice a mid-file range out of a full 200 body", () => {
    expect(
      ignoredRangeExceedsLocalSlice(
        `bytes=${LOCAL_RANGE_SLICE_MAX_START + 1}-`,
        200,
      ),
    ).toBe(true);
    expect(ignoredRangeExceedsLocalSlice("bytes=0-511", 200)).toBe(false);
    expect(
      ignoredRangeExceedsLocalSlice(
        `bytes=${LOCAL_RANGE_SLICE_MAX_START + 1}-`,
        206,
      ),
    ).toBe(false);
  });

  it("slices a stream to a byte range and stops pulling", async () => {
    const source = new Uint8Array(1000);
    for (let index = 0; index < source.length; index += 1) {
      source[index] = index % 256;
    }
    const body = streamFromChunks([
      source.subarray(0, 400),
      source.subarray(400, 800),
      source.subarray(800),
    ]);

    const sliced = sliceStreamToByteRange(body, 350, 650);
    const bytes = new Uint8Array(await new Response(sliced).arrayBuffer());
    expect(bytes.byteLength).toBe(301);
    expect(bytes[0]).toBe(350 % 256);
    expect(bytes[bytes.byteLength - 1]).toBe(650 % 256);
  });
});

it("identifies MP4 without waiting for the next network chunk", async () => {
  const head = new Uint8Array([0, 0, 0, 16, 102, 116, 121, 112]);
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(head);
    },
  });
  const sniff = await sniffUpstreamBody(body);
  expect(sniff.kind).toBe("mp4");
  const reader = sniff.stream.getReader();
  expect((await reader.read()).value).toBe(head);
  await reader.cancel();
});

it("replays large media chunks without copying them", async () => {
  const chunk = new Uint8Array(1024 * 1024);
  chunk[0] = chunk[188] = 0x47;
  const sniff = await sniffUpstreamBody(streamFromChunks([chunk]));
  const reader = sniff.stream.getReader();
  expect((await reader.read()).value).toBe(chunk);
  await reader.cancel();
});

it("respects downstream backpressure while slicing a large range", async () => {
  let pulls = 0;
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      pulls++;
      controller.enqueue(new Uint8Array(1024));
      if (pulls === 100) controller.close();
    },
    cancel() {
      cancelled = true;
    },
  });
  const reader = sliceStreamToByteRange(body, 0, 100 * 1024 - 1).getReader();
  await reader.read();
  await new Promise((resolve) => setTimeout(resolve, 0));
  expect(pulls).toBeLessThanOrEqual(3);
  await reader.cancel();
  expect(cancelled).toBe(true);
});

it.each([1, 4, 7, 8, 188, 189, 511])(
  "preserves split MPEG-TS headers and payload at chunk size %i",
  async (size) => {
    const payload = new Uint8Array(1024);
    for (let index = 0; index < payload.length; index++)
      payload[index] = index % 256;
    payload[0] = payload[188] = 0x47;
    const chunks = Array.from(
      { length: Math.ceil(payload.length / size) },
      (_, index) => payload.subarray(index * size, (index + 1) * size),
    );
    const sniff = await sniffUpstreamBody(streamFromChunks(chunks));
    expect(sniff.kind).toBe("mpeg-ts");
    expect([
      ...new Uint8Array(await new Response(sniff.stream).arrayBuffer()),
    ]).toEqual([...payload]);
  },
);

it.each([0, 3, 511, 512, 2048])(
  "preserves non-media bodies of length %i",
  async (size) => {
    const payload = new TextEncoder().encode("x".repeat(size));
    const sniff = await sniffUpstreamBody(streamFromChunks([payload]));
    expect(sniff.kind).toBe("other");
    expect([
      ...new Uint8Array(await new Response(sniff.stream).arrayBuffer()),
    ]).toEqual([...payload]);
  },
);

it("propagates cancellation through the sniffed stream", async () => {
  let reason: unknown;
  const chunk = new Uint8Array(512);
  chunk[0] = chunk[188] = 0x47;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(chunk);
    },
    cancel(value) {
      reason = value;
    },
  });
  const sniff = await sniffUpstreamBody(body);
  await sniff.stream.cancel("source changed");
  expect(reason).toBe("source changed");
});

it("streams a range across discarded chunks and cancels at the exact end", async () => {
  let cancelled = false;
  let index = 0;
  const body = new ReadableStream<Uint8Array>({
    pull(controller) {
      controller.enqueue(Uint8Array.of(index++, index++));
    },
    cancel() {
      cancelled = true;
    },
  });
  const output = await new Response(
    sliceStreamToByteRange(body, 5, 9),
  ).arrayBuffer();
  expect([...new Uint8Array(output)]).toEqual([5, 6, 7, 8, 9]);
  expect(cancelled).toBe(true);
});
