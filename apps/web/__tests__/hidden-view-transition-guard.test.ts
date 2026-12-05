import { afterEach, describe, expect, it, vi } from "vitest";

type GuardDocument = {
  startViewTransition?: (options: {
    update?: () => void | Promise<void>;
    types?: string[];
  }) => unknown;
};

const doc = document as unknown as GuardDocument;

const setVisibility = (state: "visible" | "hidden") => {
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => state,
  });
};

const importGuard = async () => {
  vi.resetModules();
  return import("@/lib/view-transitions/hidden-transition-guard");
};

afterEach(() => {
  Reflect.deleteProperty(document, "startViewTransition");
  setVisibility("visible");
});

describe("installHiddenViewTransitionGuard", () => {
  it("delegates to the native implementation while visible", async () => {
    const { installHiddenViewTransitionGuard } = await importGuard();
    const native = vi.fn(() => ({ ready: Promise.resolve() }));
    doc.startViewTransition = native;
    setVisibility("visible");

    installHiddenViewTransitionGuard();
    doc.startViewTransition?.({
      update: () => undefined,
      types: ["nav-forward"],
    });

    expect(native).toHaveBeenCalledTimes(1);
    expect(native).toHaveBeenCalledWith({
      update: expect.any(Function),
      types: ["nav-forward"],
    });
  });

  it("skips the native call and commits the update while hidden", async () => {
    const { installHiddenViewTransitionGuard } = await importGuard();
    const native = vi.fn();
    doc.startViewTransition = native;
    setVisibility("hidden");

    installHiddenViewTransitionGuard();
    const update = vi.fn();
    const transition = doc.startViewTransition?.({ update }) as {
      ready: Promise<void>;
      finished: Promise<void>;
    };

    expect(native).not.toHaveBeenCalled();
    await expect(transition.ready).resolves.toBeUndefined();
    await expect(transition.finished).resolves.toBeUndefined();
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("is a no-op when the browser lacks the View Transition API", async () => {
    const { installHiddenViewTransitionGuard } = await importGuard();
    Reflect.deleteProperty(document, "startViewTransition");

    expect(() => installHiddenViewTransitionGuard()).not.toThrow();
    expect(doc.startViewTransition).toBeUndefined();
  });

  it("installs only once", async () => {
    const { installHiddenViewTransitionGuard } = await importGuard();
    const native = vi.fn(() => ({ ready: Promise.resolve() }));
    doc.startViewTransition = native;

    installHiddenViewTransitionGuard();
    const patched = doc.startViewTransition;
    installHiddenViewTransitionGuard();

    expect(doc.startViewTransition).toBe(patched);
  });
});
