import { html, text } from "@/emails/email-helpers";
import {
  MAGIC_LINK_PREHEADER,
  MAGIC_LINK_RESEND_FROM,
  MAGIC_LINK_RESEND_FROM_PRODUCTION,
  MAGIC_LINK_RESEND_SUBJECT,
} from "@/lib/constants";
import { describe, expect, it } from "vitest";

const url = "https://tvtvme.com/api/auth/callback/resend?token=example-token";

describe("magic link email", () => {
  it("renders one linked action and does not repeat the sign-in line or the raw url", async () => {
    const markup = await html({ url, host: "tvtvme.com" });
    const withoutLinks = markup.replace(/<a\b[^>]*>[\s\S]*?<\/a>/gi, "");

    expect(markup).toContain(`href="${url}"`);
    expect(markup).toContain("Sign in");
    expect(markup).toContain(MAGIC_LINK_PREHEADER);
    expect(markup.indexOf(MAGIC_LINK_PREHEADER)).toBeLessThan(
      markup.indexOf("Sign in"),
    );
    expect(markup).toContain(
      "This link expires in 24 hours and can only be used once.",
    );
    expect(markup).toContain(
      "If you did not request this email, you can ignore it.",
    );
    expect(markup).not.toContain("Use this link to sign in");
    expect(markup).not.toContain("Sign in to tvtvme");
    expect(markup.split(MAGIC_LINK_PREHEADER).length - 1).toBe(1);
    expect(withoutLinks).not.toContain(url);
    expect(markup).not.toMatch(/<img\b/i);
    expect(markup).not.toMatch(/linear-gradient/i);
    expect(markup).not.toMatch(/[\u{1F300}-\u{1FAFF}]/u);
  });

  it("includes a matching plain-text body", () => {
    const body = text({ url, host: "tvtvme.com" });

    expect(body.startsWith("Sign in to tvtvme")).toBe(false);
    expect(body).not.toContain("sign in to tvtvme");
    expect(body).not.toContain("Use this link to sign in");
    expect(body).toContain(
      "This link expires in 24 hours and can only be used once.",
    );
    expect(body).toContain("Sign in");
    expect(body).toContain(url);
    expect(body).toContain("If you did not request this email");
  });

  it("uses a recognizable from address and subject", () => {
    expect(MAGIC_LINK_RESEND_SUBJECT).toBe("Sign in to tvtvme");
    expect(MAGIC_LINK_PREHEADER).not.toBe(MAGIC_LINK_RESEND_SUBJECT);
    expect(MAGIC_LINK_PREHEADER).not.toContain(MAGIC_LINK_RESEND_SUBJECT);
    expect(MAGIC_LINK_RESEND_FROM_PRODUCTION).toBe("tvtvme <hello@tvtvme.com>");
    expect(MAGIC_LINK_RESEND_FROM).toMatch(/tvtvme </);
  });
});
