import { spawn } from "node:child_process";

import { readTsAudioTracks } from "./ts-audio-tracks";
import { DOLBY_SEGMENT_LIMIT, dolbyToAacArgs } from "./vidrock-dolby";

const MAX_TRANSCODES = 2;
const TRANSCODE_TIMEOUT_MS = 4_000;
let activeTranscodes = 0;

export function hasSingleDolbyTrack(head: Uint8Array): boolean {
  const tracks = readTsAudioTracks(head);
  const type = tracks[0]?.streamType;
  // Private PES (0x06) is included by the parser only with a Dolby descriptor.
  return (
    tracks.length === 1 && (type === 0x06 || type === 0x81 || type === 0x87)
  );
}

async function readDolbySegment(
  stream: ReadableStream<Uint8Array>,
): Promise<Buffer<ArrayBuffer> | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > DOLBY_SEGMENT_LIMIT) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

export async function repairDolbySegment(
  stream: ReadableStream<Uint8Array>,
  signal: AbortSignal,
): Promise<{ body: BodyInit; converted: boolean } | null> {
  if (activeTranscodes >= MAX_TRANSCODES) {
    return { body: stream, converted: false };
  }
  activeTranscodes += 1;
  try {
    const input = await readDolbySegment(stream);
    if (!input) return null;
    const output = await transcodeDolbySegment(input, signal);
    return { body: output ?? input, converted: output !== null };
  } finally {
    activeTranscodes -= 1;
  }
}

function transcodeDolbySegment(
  input: Uint8Array,
  signal: AbortSignal,
): Promise<Buffer<ArrayBuffer> | null> {
  if (signal.aborted) return Promise.resolve(null);

  return new Promise<Buffer<ArrayBuffer> | null>((resolve) => {
    // Only a validated proxy response enters FFmpeg. The process gets bytes
    // over stdin and cannot open a remote URL or auto-detect another format.
    const child = spawn(
      "ffmpeg",
      [
        "-hide_banner",
        "-loglevel",
        "error",
        "-nostdin",
        "-protocol_whitelist",
        "pipe",
        ...dolbyToAacArgs("pipe:0", "pipe:1"),
      ],
      { stdio: ["pipe", "pipe", "ignore"], signal, killSignal: "SIGKILL" },
    );
    const chunks: Buffer[] = [];
    let size = 0;
    const timer = setTimeout(() => child.kill("SIGKILL"), TRANSCODE_TIMEOUT_MS);
    child.stdout.on("data", (chunk: Buffer) => {
      size += chunk.byteLength;
      if (size > DOLBY_SEGMENT_LIMIT) {
        child.kill("SIGKILL");
        return;
      }
      chunks.push(chunk);
    });
    child.stdin.on("error", () => child.kill("SIGKILL"));
    child.on("error", () => child.kill("SIGKILL"));
    child.once("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 || signal.aborted || size > DOLBY_SEGMENT_LIMIT) {
        resolve(null);
        return;
      }
      const output = Buffer.concat(chunks, size);
      const tracks = readTsAudioTracks(output.subarray(0, 8192));
      resolve(
        tracks.some((track) => track.streamType === 0x0f) ? output : null,
      );
    });
    child.stdin.end(input);
  });
}
