import { readTsAudioTracks } from "./ts-audio-tracks";
import { DOLBY_SEGMENT_LIMIT, dolbyToAacArgs } from "./vidrock-dolby";

let worker: Worker | null = null;
let activeJobs = 0;
let idleTimer: ReturnType<typeof setTimeout> | undefined;

function resetWorker(current: Worker) {
  current.terminate();
  if (worker === current) worker = null;
}

export async function transcodeDolbyInBrowser(
  input: ArrayBuffer,
  signal: AbortSignal,
): Promise<ArrayBuffer> {
  signal.throwIfAborted();
  if (input.byteLength > DOLBY_SEGMENT_LIMIT || activeJobs >= 2) {
    throw new Error("Browser audio conversion limit reached");
  }

  clearTimeout(idleTimer);
  const current = (worker ??= new Worker("/dolby-aac-worker.js"));
  activeJobs += 1;
  try {
    return await new Promise<ArrayBuffer>((resolve, reject) => {
      const { port1, port2 } = new MessageChannel();
      const timeout = setTimeout(() => {
        resetWorker(current);
        finish(new Error("Browser audio conversion timed out"));
      }, 20_000);
      const abort = () => {
        if (activeJobs === 1) resetWorker(current);
        finish(signal.reason);
      };
      const failed = () => {
        resetWorker(current);
        finish(new Error("Browser audio converter failed to load"));
      };
      const finish = (error?: unknown, output?: ArrayBuffer) => {
        clearTimeout(timeout);
        current.removeEventListener("error", failed);
        signal.removeEventListener("abort", abort);
        port1.close();
        port2.close();
        if (output) resolve(output);
        else reject(error);
      };

      signal.addEventListener("abort", abort, { once: true });
      current.addEventListener("error", failed, { once: true });
      port1.onmessage = ({ data }: MessageEvent<unknown>) => {
        if (
          data instanceof ArrayBuffer &&
          data.byteLength <= DOLBY_SEGMENT_LIMIT &&
          readTsAudioTracks(
            new Uint8Array(data, 0, Math.min(data.byteLength, 8192)),
          ).some((track) => track.streamType === 0x0f)
        ) {
          finish(undefined, data);
        } else {
          finish(new Error("Browser conversion produced no AAC audio"));
        }
      };
      try {
        current.postMessage(
          { input, args: dolbyToAacArgs("input.ts", "output.ts") },
          [input, port2],
        );
      } catch (error) {
        finish(error);
      }
    });
  } finally {
    activeJobs -= 1;
    if (!activeJobs && worker) {
      const idleWorker = worker;
      idleTimer = setTimeout(() => resetWorker(idleWorker), 60_000);
    }
  }
}
