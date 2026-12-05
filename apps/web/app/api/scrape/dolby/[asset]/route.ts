import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import { join } from "node:path";

import {
  isClosedControllerError,
  nodeReadableToWeb,
} from "@/lib/http/node-readable-to-web";

const CONTENT_TYPES = {
  "ffmpeg-core.js": "text/javascript",
  "ffmpeg-core.wasm": "application/wasm",
} as const;

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ asset: string }> },
) {
  const { asset } = await params;
  if (asset !== "ffmpeg-core.js" && asset !== "ffmpeg-core.wasm") {
    return new Response(null, { status: 404 });
  }

  const path = join(process.cwd(), "node_modules/@ffmpeg/core/dist/umd", asset);
  const info = await stat(path).catch(() => null);
  if (!info?.isFile()) return new Response(null, { status: 404 });

  const reader = nodeReadableToWeb(createReadStream(path)).getReader();
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await reader.read();
        if (done) controller.close();
        else controller.enqueue(value);
      } catch (error) {
        try {
          controller.error(error);
        } catch (closeError) {
          if (!isClosedControllerError(closeError)) throw closeError;
        }
      }
    },
    cancel: (reason) => reader.cancel(reason),
  });

  return new Response(body, {
    headers: {
      "Content-Type": CONTENT_TYPES[asset],
      "Content-Length": String(info.size),
      "Cache-Control": "public, max-age=86400",
    },
  });
}
