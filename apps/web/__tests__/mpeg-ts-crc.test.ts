import { describe, expect, it } from "vitest";
import { mpegTsCrc32 } from "@/lib/scrape/mpeg-ts-crc";

const ascii = (text: string) =>
  Uint8Array.from(text, (char) => char.charCodeAt(0));

describe("mpegTsCrc32", () => {
  it("matches the MPEG-2 check value for ASCII 123456789", () => {
    expect(mpegTsCrc32(ascii("123456789"))).toBe(0x0376e6e7);
  });

  it("returns the initial remainder for empty input", () => {
    expect(mpegTsCrc32(new Uint8Array())).toBe(0xffffffff);
  });

  it("stays in the unsigned 32-bit range", () => {
    const crc = mpegTsCrc32(ascii("123456789"));
    expect(crc).toBe(crc >>> 0);
    expect(crc).toBeGreaterThanOrEqual(0);
    expect(crc).toBeLessThanOrEqual(0xffffffff);
  });
});
