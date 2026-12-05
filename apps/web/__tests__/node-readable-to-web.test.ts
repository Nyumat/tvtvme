import { PassThrough, Readable } from "node:stream";
import { describe, expect, it } from "vitest";

import {
  installNodeReadableToWebPatch,
  nodeReadableToWeb,
} from "@/lib/http/node-readable-to-web";

const readAll = async (
  stream: ReadableStream<Uint8Array>,
): Promise<Uint8Array> => {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    length += value.byteLength;
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
};

describe("nodeReadableToWeb", () => {
  it("copies a node readable into a web stream", async () => {
    const source = Readable.from([Buffer.from("hello"), Buffer.from("!")]);
    const bytes = await readAll(nodeReadableToWeb(source));
    expect(Buffer.from(bytes).toString()).toBe("hello!");
  });

  it("forwards a node stream error to the reader", async () => {
    const source = new PassThrough();
    const pending = nodeReadableToWeb(source).getReader().read();
    source.destroy(new Error("boom"));
    await expect(pending).rejects.toThrow("boom");
  });

  it("does not throw when data arrives after the web stream is canceled", async () => {
    const uncaught: unknown[] = [];
    const onUncaught = (error: unknown) => {
      uncaught.push(error);
    };
    process.on("uncaughtException", onUncaught);
    try {
      const source = new PassThrough();
      const reader = nodeReadableToWeb(source).getReader();
      source.write(Buffer.from("a"));
      expect(Buffer.from((await reader.read()).value!).toString()).toBe("a");
      await reader.cancel();
      source.write(Buffer.from("late"));
      source.destroy(new Error("reset"));
      await new Promise((resolve) => setTimeout(resolve, 30));
      expect(uncaught).toEqual([]);
    } finally {
      process.off("uncaughtException", onUncaught);
    }
  });

  it("patches Readable.toWeb so a late chunk cannot escape", async () => {
    const original = Readable.toWeb;
    try {
      installNodeReadableToWebPatch();
      const patched = Readable.toWeb;
      installNodeReadableToWebPatch();
      expect(Readable.toWeb).toBe(patched);

      const source = new PassThrough();
      const reader = patched(source).getReader();
      source.write(Buffer.from("ok"));
      const first = await reader.read();
      expect(Buffer.from(first.value!).toString()).toBe("ok");
      await reader.cancel();
      expect(() => source.write(Buffer.from("late"))).not.toThrow();
    } finally {
      Readable.toWeb = original;
    }
  });
});
