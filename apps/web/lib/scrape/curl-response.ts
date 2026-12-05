import "server-only";

import { spawn } from "node:child_process";

import {
  isClosedControllerError,
  nodeReadableToWeb,
} from "@/lib/http/node-readable-to-web";

/** curl --compressed asks for gzip, which makes many origins ignore Range. */
export const curlCompressesResponse = (
  headers: Record<string, string>,
): boolean =>
  !Object.entries(headers).some(
    ([name, value]) => name.toLowerCase() === "range" && value.length > 0,
  );

/** Parse only the header prefix, then stream media; cancellation closes curl. */
export async function fetchCurlResponse(
  url: string,
  headers: Record<string, string>,
  signal: AbortSignal,
  proxyUrl?: string,
  method = "GET",
): Promise<Response | null> {
  if (signal.aborted || (method !== "GET" && method !== "HEAD")) return null;
  const args = [
    "--location",
    "--max-redirs",
    "5",
    "--silent",
    "--show-error",
    "--no-buffer",
    "--max-time",
    "30",
    "--proto",
    "=https",
    "--proto-redir",
    "=https",
    "--suppress-connect-headers",
    "--include",
  ];
  const compress = curlCompressesResponse(headers);
  if (compress) args.push("--compressed");
  if (method === "HEAD") args.push("--head");
  if (proxyUrl) args.push("--proxy", proxyUrl);
  let sentEncoding = false;
  for (const [name, value] of Object.entries(headers)) {
    if (/[\r\n]/.test(name + value)) return null;
    // curl must negotiate its own encoding so its decoded stream matches headers.
    if (compress && name.toLowerCase() === "accept-encoding") continue;
    if (name.toLowerCase() === "accept-encoding") sentEncoding = true;
    args.push("--header", `${name}: ${value}`);
  }
  if (!compress && !sentEncoding) {
    args.push("--header", "Accept-Encoding: identity");
  }
  args.push("--url", url);

  const child = spawn("curl", args, { stdio: ["ignore", "pipe", "pipe"] });
  const stdout = child.stdout;
  if (!stdout) {
    child.kill();
    return null;
  }
  // Drain bounded-error output without accumulating URLs or secret headers.
  child.stderr?.resume();
  const stop = () => {
    child.kill("SIGKILL");
    stdout.destroy();
  };
  signal.addEventListener("abort", stop, { once: true });
  let processError: Error | null = null;
  const closed = new Promise<void>((resolve) => {
    child.once("error", () => {
      processError = new Error("Upstream curl request failed");
    });
    child.once("close", (code) => {
      if (code !== 0)
        processError = new Error("Upstream curl stream interrupted");
      signal.removeEventListener("abort", stop);
      resolve();
    });
  });

  return new Promise((resolve) => {
    let settled = false;
    let buffer: Buffer = Buffer.alloc(0);
    let headerBytes = 0;
    const finish = (response: Response | null) => {
      if (settled) return;
      settled = true;
      resolve(response);
    };
    void closed.then(() => finish(null));
    stdout.on("error", () => finish(null));
    const onData = (chunk: Buffer) => {
      if (settled) return;
      buffer = Buffer.concat([buffer, chunk]);
      let boundary: number;
      while ((boundary = buffer.indexOf("\r\n\r\n")) >= 0) {
        headerBytes += boundary + 4;
        if (headerBytes > 64 * 1024) {
          stop();
          finish(null);
          return;
        }
        const block = buffer.subarray(0, boundary).toString("latin1");
        buffer = buffer.subarray(boundary + 4);
        const [statusLine, ...lines] = block.split("\r\n");
        const status = Number(statusLine?.match(/^HTTP\/\S+\s+(\d{3})/)?.[1]);
        const responseHeaders = new Headers();
        try {
          for (const line of lines) {
            const separator = line.indexOf(":");
            if (separator > 0)
              responseHeaders.append(
                line.slice(0, separator),
                line.slice(separator + 1).trim(),
              );
          }
        } catch {
          stop();
          finish(null);
          return;
        }
        if (status >= 100 && status < 200) continue;
        if (
          [301, 302, 303, 307, 308].includes(status) &&
          responseHeaders.has("location")
        )
          continue;
        if (status < 200 || status > 599 || !Number.isFinite(status)) {
          stop();
          finish(null);
          return;
        }
        responseHeaders.delete("transfer-encoding");
        responseHeaders.delete("connection");
        if (responseHeaders.has("content-encoding")) {
          responseHeaders.delete("content-encoding");
          responseHeaders.delete("content-length");
        }
        stdout.pause();
        stdout.removeListener("data", onData);
        if (buffer.byteLength > 0) stdout.unshift(buffer);
        buffer = Buffer.alloc(0);
        if (method === "HEAD" || [204, 205, 304].includes(status)) {
          stdout.resume();
          finish(new Response(null, { status, headers: responseHeaders }));
          return;
        }
        const source = nodeReadableToWeb(stdout, {
          highWaterMark: 64 * 1024,
          size: (chunk) => chunk.byteLength,
        });
        const reader = source.getReader();
        const body = new ReadableStream<Uint8Array>({
          async pull(controller) {
            try {
              if (signal.aborted)
                throw new DOMException("Aborted", "AbortError");
              const { done, value } = await reader.read();
              if (done) {
                await closed;
                if (processError) throw processError;
                controller.close();
              } else {
                controller.enqueue(value);
              }
            } catch (error) {
              stop();
              try {
                controller.error(error);
              } catch (closeError) {
                if (!isClosedControllerError(closeError)) throw closeError;
              }
            }
          },
          async cancel() {
            stop();
            await reader.cancel().catch(() => undefined);
          },
        });
        finish(new Response(body, { status, headers: responseHeaders }));
        return;
      }
      if (headerBytes + buffer.byteLength > 64 * 1024) {
        stop();
        finish(null);
      }
    };
    stdout.on("data", onData);
    // Registration and spawn can race an already queued abort.
    if (signal.aborted) stop();
  });
}
