import { afterEach, describe, expect, it } from "vitest";
import {
  resolvePasskeyEndpointUrls,
  resolveWebAuthnRelatedOrigins,
  resolveWebAuthnRpId,
} from "@/lib/passkeys/rp-config";

const originalEnv = { ...process.env };

afterEach(() => {
  process.env = { ...originalEnv };
});

describe("passkey rp config", () => {
  it("uses configured rp id when provided", () => {
    process.env.WEBAUTHN_RP_ID = "tvtvme.com";
    process.env.AUTH_URL = "https://tvtvme.com";
    expect(resolveWebAuthnRpId()).toBe("tvtvme.com");
  });

  it("includes related origins from env", () => {
    process.env.AUTH_URL = "https://tvtvme.com";
    process.env.WEBAUTHN_RELATED_ORIGINS =
      "https://preview.tvtvme.com,https://staging.tvtvme.com";
    const origins = resolveWebAuthnRelatedOrigins();
    expect(origins).toContain("https://tvtvme.com");
    expect(origins).toContain("https://preview.tvtvme.com");
  });

  it("advertises settings endpoints for passkey management", () => {
    process.env.AUTH_URL = "https://tvtvme.com";
    expect(resolvePasskeyEndpointUrls()).toEqual({
      enroll: "https://tvtvme.com/settings",
      manage: "https://tvtvme.com/settings",
    });
  });
});
