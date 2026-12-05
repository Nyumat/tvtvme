"use client";

let installed = false;

type ViewTransitionLike = {
  updateCallbackDone: Promise<void>;
  ready: Promise<void>;
  finished: Promise<void>;
  skipTransition: () => void;
  types: string[];
};

type StartViewTransitionOptions = {
  update?: () => void | Promise<void>;
  types?: string[];
};

type StartViewTransition = (
  options: StartViewTransitionOptions,
) => ViewTransitionLike;

/**
 * Chrome rejects `document.startViewTransition` with an `InvalidStateError`
 * whose message is "Transition was aborted because of invalid state. Document
 * hidden". React only recognizes the shorter "Transition was aborted because of
 * invalid state" (see customizeViewTransitionError in react-dom), so the benign
 * abort escapes to Next's `onRecoverableError` and the dev overlay.
 *
 * Intercept the call while the document is hidden and resolve the transition
 * immediately, so the update still commits but no native animation is started.
 */
export const installHiddenViewTransitionGuard = (): void => {
  if (installed || typeof document === "undefined") {
    return;
  }

  const target = document as unknown as {
    startViewTransition?: StartViewTransition;
  };
  const original = target.startViewTransition;
  if (typeof original !== "function") {
    return;
  }

  installed = true;

  target.startViewTransition = (options) => {
    if (document.visibilityState !== "hidden") {
      return original.call(document, options);
    }

    const settled = Promise.resolve()
      .then(() => options?.update?.())
      .then(() => undefined);

    return {
      updateCallbackDone: settled,
      ready: settled,
      finished: settled,
      skipTransition: () => undefined,
      types: options?.types ?? [],
    };
  };
};
