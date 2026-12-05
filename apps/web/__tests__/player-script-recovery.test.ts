import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const nextScript = async (kind: string): Promise<HTMLScriptElement> => {
  await vi.waitFor(() => {
    expect(
      document.querySelector(`script[data-player="${kind}"]`),
    ).not.toBeNull();
  });
  return document.querySelector<HTMLScriptElement>(
    `script[data-player="${kind}"]`,
  ) as HTMLScriptElement;
};

describe("player script recovery", () => {
  beforeEach(() => {
    vi.resetModules();
    sessionStorage.clear();
    document.head.innerHTML = "";
  });
  afterEach(() => {
    document.head.innerHTML = "";
  });

  it("replaces a failed compat script so a retry can finish", async () => {
    const { loadMoviCompat, isMoviCompatLoaded } = await import(
      "@/lib/player/load-player"
    );
    const firstAttempt = loadMoviCompat();
    const failure = expect(firstAttempt).rejects.toThrow("Failed to load");
    const firstScript = await nextScript("compat");
    firstScript.dispatchEvent(new Event("error"));
    await failure;

    expect(firstScript.isConnected).toBe(false);
    const retry = loadMoviCompat();
    const replacement = await nextScript("compat");
    expect(replacement).not.toBe(firstScript);
    replacement.dispatchEvent(new Event("load"));
    await retry;
    expect(isMoviCompatLoaded()).toBe(true);
  });
});
