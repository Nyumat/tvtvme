import { finished, Readable } from "node:stream";

const PATCHED = Symbol.for("nyumatflix.nodeReadableToWeb");

/** Node's Readable.toWeb enqueues after cancel and that throw escapes the request. */
export const isClosedControllerError = (error: unknown): boolean =>
  error instanceof Error &&
  "code" in error &&
  error.code === "ERR_INVALID_STATE" &&
  (error.message.includes("Controller is already closed") ||
    error.message.includes("ReadableStream is already closed"));

const defaultStrategy = (source: Readable): QueuingStrategy<Uint8Array> => {
  const highWaterMark = source.readableHighWaterMark;
  if (source.readableObjectMode) {
    return new CountQueuingStrategy({ highWaterMark });
  }
  return new ByteLengthQueuingStrategy({ highWaterMark });
};

/**
 * Web stream over a Node readable. Unlike `Readable.toWeb`, a data or end
 * event that arrives after cancel cannot throw out of the event handler.
 */
export const nodeReadableToWeb = (
  source: Readable,
  strategy?: QueuingStrategy<Uint8Array>,
): ReadableStream<Uint8Array> => {
  if (source.destroyed || !source.readable) {
    const closed = new ReadableStream<Uint8Array>();
    void closed.cancel();
    return closed;
  }

  let controllerRef: ReadableStreamDefaultController<Uint8Array> | null = null;
  let closed = false;
  let stopWatching = () => {
    // Replaced once `finished` is attached.
  };

  const detachData = () => {
    source.off("data", onData);
  };

  const markClosed = () => {
    closed = true;
    detachData();
  };

  function onData(chunk: unknown) {
    const controller = controllerRef;
    if (closed || !controller) return;
    const value =
      !source.readableObjectMode && Buffer.isBuffer(chunk)
        ? new Uint8Array(chunk)
        : (chunk as Uint8Array);
    try {
      controller.enqueue(value);
    } catch (error) {
      if (!isClosedControllerError(error)) throw error;
      markClosed();
      return;
    }
    if (
      !closed &&
      controller.desiredSize !== null &&
      controller.desiredSize <= 0
    ) {
      source.pause();
    }
  }

  source.pause();
  source.on("data", onData);
  stopWatching = finished(source, (error) => {
    stopWatching();
    // A second error after end must not become ERR_UNHANDLED_ERROR.
    source.on("error", () => {
      // The stream already ended. Swallow a late error event.
    });
    const controller = controllerRef;
    const alreadyClosed = closed;
    markClosed();
    if (alreadyClosed || !controller) return;
    try {
      if (error) controller.error(error);
      else controller.close();
    } catch (closeError) {
      if (!isClosedControllerError(closeError)) throw closeError;
    }
  });

  return new ReadableStream<Uint8Array>(
    {
      start(controller) {
        controllerRef = controller;
      },
      pull() {
        if (!closed) source.resume();
      },
      cancel(reason) {
        // Leave the finished() watcher attached until destroy emits, or the
        // abort reason is reported as an unhandled stream error.
        markClosed();
        source.destroy(
          reason instanceof Error
            ? reason
            : new DOMException("The operation was aborted.", "AbortError"),
        );
      },
    },
    strategy ?? defaultStrategy(source),
  );
};

/** Next renders and curl playback both call `Readable.toWeb`. */
export const installNodeReadableToWebPatch = (): void => {
  const current = Readable.toWeb as typeof Readable.toWeb & {
    [PATCHED]?: boolean;
  };
  if (current[PATCHED]) return;

  const patched = ((
    stream: Readable,
    options?: { strategy?: QueuingStrategy<Uint8Array> },
  ) => nodeReadableToWeb(stream, options?.strategy)) as typeof Readable.toWeb;
  patched[PATCHED] = true;
  Readable.toWeb = patched;
};
