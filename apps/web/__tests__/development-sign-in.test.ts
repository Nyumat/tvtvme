import { afterEach, describe, expect, it, vi } from "vitest";
import {
  isDevelopmentSignIn,
  withDevelopmentSignIn,
} from "@/lib/auth/development-sign-in";
import { isLocalDevelopmentRequest } from "@/lib/auth/local-development";

afterEach(() => vi.unstubAllEnvs());

describe("local development account switching", () => {
  it.each(["localhost:3001", "127.0.0.1:3001", "[::1]:3001"])(
    "accepts local development on %s",
    (host) => {
      expect(
        isLocalDevelopmentRequest(
          new Headers({ host, origin: `http://${host}` }),
          "development",
        ),
      ).toBe(true);
    },
  );

  it.each<Record<string, string>>([
    {},
    { host: "tvtvme.com" },
    { host: "localhost.evil.test" },
    { host: "192.168.1.2:3001" },
    { host: "localhost:3001", origin: "https://evil.test" },
    { host: "localhost:3001", origin: "http://localhost:3002" },
    { host: "localhost:3001", "x-forwarded-host": "tvtvme.com" },
    { host: "localhost:3001@evil.test" },
    { host: "localhost:3001/path" },
  ])("rejects nonlocal or malformed requests: %o", (headers) => {
    expect(isLocalDevelopmentRequest(new Headers(headers), "development")).toBe(
      false,
    );
  });

  it.each(["production", "test"] as const)(
    "is disabled in %s",
    (environment) => {
      expect(
        isLocalDevelopmentRequest(
          new Headers({ host: "localhost:3001" }),
          environment,
        ),
      ).toBe(false);
    },
  );

  it("requires the guarded action context and isolates concurrent requests", async () => {
    vi.stubEnv("NODE_ENV", "development");
    expect(isDevelopmentSignIn()).toBe(false);
    await Promise.all([
      withDevelopmentSignIn(async () => {
        await Promise.resolve();
        expect(isDevelopmentSignIn()).toBe(true);
      }),
      Promise.resolve().then(() => expect(isDevelopmentSignIn()).toBe(false)),
    ]);
    expect(isDevelopmentSignIn()).toBe(false);
  });

  it("refuses the provider even inside its action context in production", async () => {
    vi.stubEnv("NODE_ENV", "production");
    await withDevelopmentSignIn(async () =>
      expect(isDevelopmentSignIn()).toBe(false),
    );
  });
});
