import { DrizzleAdapter } from "@auth/drizzle-adapter";
import { is } from "drizzle-orm";
import { PgDatabase } from "drizzle-orm/pg-core";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));

const globalDb = globalThis as typeof globalThis & {
  __tvtvmeSql?: { end: (options?: { timeout?: number }) => Promise<void> };
  __tvtvmeDb?: unknown;
};

const resetDbModule = () => {
  const sql = globalDb.__tvtvmeSql;
  delete globalDb.__tvtvmeSql;
  delete globalDb.__tvtvmeDb;
  vi.resetModules();
  return sql?.end({ timeout: 0 }).catch(() => undefined);
};

describe("db client prerender", () => {
  afterEach(async () => {
    await resetDbModule();
  });

  it("does not call Math.random until the database is used", async () => {
    await resetDbModule();
    const random = vi.spyOn(Math, "random");

    const { db } = await import("@/db/client");

    expect(random).not.toHaveBeenCalled();
    expect(is(db, PgDatabase)).toBe(true);
    expect(() => DrizzleAdapter(db)).not.toThrow();
    expect(random).not.toHaveBeenCalled();

    expect(typeof db.select).toBe("function");
    expect(db.select()).toBeTruthy();
    expect(typeof db.$client.end).toBe("function");
    expect(random).toHaveBeenCalled();
    await db.$client.end({ timeout: 0 });
  });
});
