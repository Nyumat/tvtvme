import { describe, expect, it } from "vitest";
import { isFfsHost, isFfsHostAllowedPath } from "@/lib/ffs/ffs-host-paths";

describe("ffs host on tvtvme.com", () => {
  it("is true for any hostname that starts with ffs.", () => {
    expect(isFfsHost("ffs.tvtvme.com")).toBe(true);
    expect(isFfsHost("FFS.TVTVME.COM:443")).toBe(true);
    expect(isFfsHost("ffs.example.com")).toBe(true);
  });

  it("does not treat the public hosts as ffs", () => {
    expect(isFfsHost("tvtvme.com")).toBe(false);
    expect(isFfsHost("www.tvtvme.com")).toBe(false);
    expect(isFfsHost("example.com")).toBe(false);
    expect(isFfsHost(null)).toBe(false);
  });

  it("allows the admin and auth paths and nothing else", () => {
    for (const p of [
      "/ffs",
      "/api/ffs/flags",
      "/api/auth/session",
      "/api/cap/x",
      "/api/site/x",
    ]) {
      expect(isFfsHostAllowedPath(p)).toBe(true);
    }
    for (const p of ["/", "/movies/1", "/api/scrape/x"]) {
      expect(isFfsHostAllowedPath(p)).toBe(false);
    }
  });
});
