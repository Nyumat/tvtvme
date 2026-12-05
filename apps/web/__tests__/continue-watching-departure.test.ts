import { useDepartingKeys } from "@/hooks/use-departing-keys";
import { act, renderHook } from "@testing-library/react";
import { describe, expect, test } from "vitest";

describe("useDepartingKeys", () => {
  test("holds a removed key until the slide finishes leaving", () => {
    const present = ["movie:1", "movie:2"];
    const { result, rerender } = renderHook(
      ({ visible }: { visible: string[] }) =>
        useDepartingKeys(visible, present, true),
      { initialProps: { visible: present } },
    );

    expect([...result.current.exitingKeys]).toEqual([]);

    rerender({ visible: ["movie:2"] });

    expect([...result.current.exitingKeys]).toEqual(["movie:1"]);

    act(() => {
      result.current.finishDeparture("movie:1");
    });

    expect([...result.current.exitingKeys]).toEqual([]);
  });

  test("does not bring a finished key back on the next render", () => {
    const present = ["movie:1", "movie:2"];
    const { result, rerender } = renderHook(
      ({ visible }: { visible: string[] }) =>
        useDepartingKeys(visible, present, true),
      { initialProps: { visible: present } },
    );

    rerender({ visible: ["movie:2"] });
    act(() => {
      result.current.finishDeparture("movie:1");
    });
    rerender({ visible: ["movie:2"] });

    expect(result.current.exitingKeys.size).toBe(0);
  });

  test("drops a removed key immediately when it is no longer rendered", () => {
    const { result, rerender } = renderHook(
      ({ keys }: { keys: string[] }) => useDepartingKeys(keys, keys, true),
      { initialProps: { keys: ["movie:1", "movie:2"] } },
    );

    rerender({ keys: ["movie:2"] });

    expect(result.current.exitingKeys.size).toBe(0);
  });

  test("skips the hold when animation is off", () => {
    const present = ["movie:1", "movie:2"];
    const { result, rerender } = renderHook(
      ({ visible }: { visible: string[] }) =>
        useDepartingKeys(visible, present, false),
      { initialProps: { visible: present } },
    );

    rerender({ visible: ["movie:2"] });

    expect(result.current.exitingKeys.size).toBe(0);
  });
});
