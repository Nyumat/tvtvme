import { act, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useAnilistAdultHint } from "@/hooks/use-anilist-adult-hint";
const { setDefaultAnilistId } = vi.hoisted(() => ({
  setDefaultAnilistId: vi.fn(),
}));
vi.mock("@/lib/stores/episode-store", () => ({
  useEpisodeStore: (
    select: (state: {
      setDefaultAnilistId: typeof setDefaultAnilistId;
    }) => unknown,
  ) => select({ setDefaultAnilistId }),
}));
afterEach(() => {
  vi.clearAllMocks();
  vi.unstubAllGlobals();
});
describe("AniList adult hint cache recovery", () => {
  it.each([
    { id: 998101, payload: { errors: [{ message: "Rate limited" }] } },
    { id: 998102, payload: { data: { Media: null } } },
    { id: 998103, payload: { data: { Media: { genres: [] } } } },
  ])("retries incomplete HTTP 200 for $id", async ({ id, payload }) => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce({ ok: true, json: async () => payload })
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ data: { Media: { isAdult: true, genres: [] } } }),
      });
    vi.stubGlobal("fetch", fetchMock);
    const first = renderHook(() => useAnilistAdultHint(id, false, "tv"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(setDefaultAnilistId).not.toHaveBeenCalled();
    first.unmount();
    const recovered = renderHook(() => useAnilistAdultHint(id, false, "tv"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(setDefaultAnilistId).toHaveBeenCalledWith(id, true);
    recovered.unmount();
    const cached = renderHook(() => useAnilistAdultHint(id, false, "tv"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    cached.unmount();
  });
  it("keeps a complete non-adult result cached", async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ data: { Media: { isAdult: false, genres: [] } } }),
    });
    vi.stubGlobal("fetch", fetchMock);
    const first = renderHook(() => useAnilistAdultHint(998104, false, "tv"));
    await act(async () => {
      await Promise.resolve();
    });
    first.unmount();
    const second = renderHook(() => useAnilistAdultHint(998104, false, "tv"));
    await act(async () => {
      await Promise.resolve();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(setDefaultAnilistId).not.toHaveBeenCalled();
    second.unmount();
  });
});
