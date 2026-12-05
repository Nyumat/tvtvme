import { describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

import { curlCompressesResponse } from "@/lib/scrape/curl-response";

describe("curl range requests", () => {
  it("does not ask for gzip when a byte range is set", () => {
    expect(curlCompressesResponse({ Range: "bytes=4000000-" })).toBe(false);
    expect(curlCompressesResponse({ Accept: "*/*" })).toBe(true);
  });
});
