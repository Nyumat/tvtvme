import { readFile } from "node:fs/promises";
import path from "node:path";

const ASSETS: Record<string, { file: string; type: string }> = {
  "transcode-worker.js": {
    file: "transcode-worker.js",
    type: "text/javascript; charset=utf-8",
  },
  "hevc-decode.js": {
    file: path.join("wasm", "hevc-decode.js"),
    type: "text/javascript; charset=utf-8",
  },
  "hevc-decode.wasm": {
    file: path.join("wasm", "hevc-decode.wasm"),
    type: "application/wasm",
  },
};

const coreDistDir = () =>
  path.join(process.cwd(), "node_modules/@hevcjs/core/dist");

export async function GET(
  _request: Request,
  props: { params: Promise<{ asset: string }> },
) {
  const { asset } = await props.params;
  const entry = ASSETS[asset];

  if (!entry) {
    return new Response("Not found", { status: 404 });
  }

  try {
    const body = await readFile(path.join(coreDistDir(), entry.file));

    return new Response(body, {
      headers: {
        "Cache-Control": "public, max-age=86400",
        "Content-Type": entry.type,
      },
    });
  } catch {
    return new Response("HEVC decoder asset is missing", { status: 404 });
  }
}
