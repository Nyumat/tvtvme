import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useVisibleStartupTimeout } from "@/lib/playback/use-visible-startup-timeout";

let visibility: DocumentVisibilityState;
const setVisibility = (next: DocumentVisibilityState) => {
  visibility = next;
  act(() => document.dispatchEvent(new Event("visibilitychange")));
};
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["setTimeout", "clearTimeout", "Date", "performance"],
  });
  visibility = "visible";
  vi.spyOn(document, "visibilityState", "get").mockImplementation(
    () => visibility,
  );
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe("visible startup budget", () => {
  it("does not fail a provider waiting for animation frames in a hidden page", () => {
    visibility = "hidden";
    const onTimeout = vi.fn();
    renderHook(() =>
      useVisibleStartupTimeout({
        resetKey: "source",
        timeoutMs: 30000,
        enabled: true,
        isReady: () => false,
        onTimeout,
      }),
    );
    act(() => vi.advanceTimersByTime(200000));
    expect(onTimeout).not.toHaveBeenCalled();
    setVisibility("visible");
    act(() => vi.advanceTimersByTime(29999));
    expect(onTimeout).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onTimeout).toHaveBeenCalledOnce();
  });
  it("preserves the remaining budget across repeated visibility changes", () => {
    const onTimeout = vi.fn();
    renderHook(() =>
      useVisibleStartupTimeout({
        resetKey: "source",
        timeoutMs: 30000,
        enabled: true,
        isReady: () => false,
        onTimeout,
      }),
    );
    act(() => vi.advanceTimersByTime(10000));
    setVisibility("hidden");
    act(() => vi.advanceTimersByTime(200000));
    setVisibility("visible");
    act(() => vi.advanceTimersByTime(10000));
    setVisibility("hidden");
    act(() => vi.advanceTimersByTime(200000));
    setVisibility("visible");
    act(() => vi.advanceTimersByTime(9999));
    expect(onTimeout).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(onTimeout).toHaveBeenCalledOnce();
  });
  it("gives a new source its own budget and cancels on unmount", () => {
    const onTimeout = vi.fn();
    const view = renderHook(
      ({ key }) =>
        useVisibleStartupTimeout({
          resetKey: key,
          timeoutMs: 30000,
          enabled: true,
          isReady: () => false,
          onTimeout,
        }),
      { initialProps: { key: "first" } },
    );
    act(() => vi.advanceTimersByTime(20000));
    view.rerender({ key: "second" });
    act(() => vi.advanceTimersByTime(29999));
    expect(onTimeout).not.toHaveBeenCalled();
    view.unmount();
    act(() => vi.advanceTimersByTime(60000));
    expect(onTimeout).not.toHaveBeenCalled();
  });
  it("reads the latest readiness callback without restarting the clock", () => {
    const onTimeout = vi.fn();
    const view = renderHook(
      ({ ready }) =>
        useVisibleStartupTimeout({
          resetKey: "source",
          timeoutMs: 30000,
          enabled: true,
          isReady: () => ready,
          onTimeout,
        }),
      { initialProps: { ready: false } },
    );
    act(() => vi.advanceTimersByTime(20000));
    view.rerender({ ready: true });
    act(() => vi.advanceTimersByTime(10000));
    expect(onTimeout).not.toHaveBeenCalled();
  });
});
