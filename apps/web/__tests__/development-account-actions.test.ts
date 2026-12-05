import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  headers: vi.fn(),
  signIn: vi.fn(),
  select: vi.fn(),
  from: vi.fn(),
  orderBy: vi.fn(),
}));
vi.mock("next/headers", () => ({ headers: mocks.headers }));
vi.mock("@/auth", () => ({ signIn: mocks.signIn }));
vi.mock("@/db", async () => ({
  ...(await import("@/db/schema")),
  db: { select: mocks.select },
}));

import {
  getDevelopmentAccounts,
  switchDevelopmentAccount,
} from "@/app/actions/development-account";
import { isDevelopmentSignIn } from "@/lib/auth/development-sign-in";

const initial = { error: null, success: false };

beforeEach(() => {
  vi.resetAllMocks();
  vi.stubEnv("NODE_ENV", "development");
  mocks.headers.mockResolvedValue(
    new Headers({ host: "localhost:3001", origin: "http://localhost:3001" }),
  );
  mocks.select.mockReturnValue({ from: mocks.from });
  mocks.from.mockReturnValue({ orderBy: mocks.orderBy });
});

afterEach(() => vi.unstubAllEnvs());

describe("development account actions", () => {
  it.each(["production", "test"])(
    "blocks listing and signing in in %s",
    async (environment) => {
      vi.stubEnv("NODE_ENV", environment);
      const form = new FormData();
      form.set("username", "ada");
      expect(await getDevelopmentAccounts()).toEqual([]);
      expect((await switchDevelopmentAccount(initial, form)).success).toBe(
        false,
      );
      expect(mocks.select).not.toHaveBeenCalled();
      expect(mocks.signIn).not.toHaveBeenCalled();
    },
  );

  it("blocks remote hosts before touching the database or authentication", async () => {
    mocks.headers.mockResolvedValue(new Headers({ host: "tvtvme.com" }));
    expect(await getDevelopmentAccounts()).toEqual([]);
    expect(
      (await switchDevelopmentAccount(initial, new FormData())).success,
    ).toBe(false);
    expect(mocks.select).not.toHaveBeenCalled();
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("lists only the selected avatar fields", async () => {
    mocks.orderBy.mockResolvedValue([
      { id: "ada-id", name: "ada", email: "ada@example.com", image: null },
    ]);
    expect(await getDevelopmentAccounts()).toEqual([
      { id: "ada-id", name: "ada", email: "ada@example.com", image: null },
    ]);
    expect(Object.keys(mocks.select.mock.calls[0][0])).toEqual([
      "id",
      "name",
      "email",
      "image",
    ]);
  });

  it("trims the username and authorizes only the sign-in call", async () => {
    const form = new FormData();
    form.set("username", "  ada  ");
    mocks.signIn.mockImplementation(async () => {
      expect(isDevelopmentSignIn()).toBe(true);
    });
    expect(await switchDevelopmentAccount(initial, form)).toEqual({
      error: null,
      success: true,
    });
    expect(mocks.signIn).toHaveBeenCalledWith("development", {
      username: "ada",
      userId: "",
      redirect: false,
      redirectTo: "/",
    });
    expect(isDevelopmentSignIn()).toBe(false);
  });

  it("trims an email and authorizes the sign-in call", async () => {
    const form = new FormData();
    form.set("username", "  Ada@Example.com  ");
    expect(await switchDevelopmentAccount(initial, form)).toEqual({
      error: null,
      success: true,
    });
    expect(mocks.signIn).toHaveBeenCalledWith("development", {
      username: "Ada@Example.com",
      userId: "",
      redirect: false,
      redirectTo: "/",
    });
  });

  it("rejects an email longer than 254 characters", async () => {
    const form = new FormData();
    form.set("username", `${"a".repeat(250)}@example.com`);
    expect((await switchDevelopmentAccount(initial, form)).success).toBe(false);
    expect(mocks.signIn).not.toHaveBeenCalled();
  });

  it("allows choosing an avatar without typing a username", async () => {
    const form = new FormData();
    form.set("userId", "ada-id");
    expect((await switchDevelopmentAccount(initial, form)).success).toBe(true);
    expect(mocks.signIn).toHaveBeenCalledWith(
      "development",
      expect.objectContaining({ userId: "ada-id" }),
    );
  });

  it.each(["", " ", "a".repeat(129)])(
    "rejects invalid usernames",
    async (username) => {
      const form = new FormData();
      form.set("username", username);
      expect((await switchDevelopmentAccount(initial, form)).success).toBe(
        false,
      );
      expect(mocks.signIn).not.toHaveBeenCalled();
    },
  );

  it("shows a retry message if authentication fails and clears its context", async () => {
    const form = new FormData();
    form.set("username", "ada");
    mocks.signIn.mockRejectedValue(new Error("database unavailable"));
    expect(await switchDevelopmentAccount(initial, form)).toEqual({
      error: "Could not switch accounts. Try again.",
      success: false,
    });
    expect(isDevelopmentSignIn()).toBe(false);
  });
});
