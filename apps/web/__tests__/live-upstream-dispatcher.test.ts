import { describe, expect, it } from "vitest";

import {
  isTransientLiveNetworkError,
  lookupLiveUpstream,
  orderLiveUpstreamAddresses,
} from "@/lib/live/upstream-dispatcher";

const lookup = (hostname: string) =>
  new Promise<{ address: string; family?: number }>((resolve, reject) => {
    lookupLiveUpstream(hostname, {}, (error, address, family) => {
      if (error || Array.isArray(address)) {
        reject(error ?? new Error("expected one address"));
        return;
      }

      resolve({ address, family });
    });
  });

describe("live upstream dispatcher", () => {
  it("prefers IPv4 and ignores IPv6 when an A record exists", () => {
    expect(orderLiveUpstreamAddresses(["1.1.1.1"], ["2001:db8::1"])).toEqual([
      { address: "1.1.1.1", family: 4 },
    ]);
    expect(orderLiveUpstreamAddresses([], ["2001:db8::1"])).toEqual([
      { address: "2001:db8::1", family: 6 },
    ]);
  });

  it("resolves literal addresses without DNS", async () => {
    await expect(lookup("203.0.113.8")).resolves.toEqual({
      address: "203.0.113.8",
      family: 4,
    });
  });

  it("treats undici connect timeouts as retryable", () => {
    const error = new TypeError("fetch failed", {
      cause: Object.assign(new AggregateError([]), { code: "ETIMEDOUT" }),
    });

    expect(isTransientLiveNetworkError(error)).toBe(true);
    expect(isTransientLiveNetworkError(new Error("playlist parse"))).toBe(
      false,
    );
  });
});
