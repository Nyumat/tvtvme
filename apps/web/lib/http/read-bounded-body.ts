/** Read at most the byte budget, then close the upstream even if it ignored Range. */
export async function readBoundedBody(
  response: Response,
  maxBytes: number,
  requireComplete = false,
): Promise<Uint8Array> {
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let length = 0;
  try {
    while (requireComplete || length < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      if (requireComplete && length + value.byteLength > maxBytes) {
        throw new Error("Response exceeds prefetch byte budget");
      }
      const chunk = value.subarray(0, maxBytes - length);
      chunks.push(chunk);
      length += chunk.byteLength;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

export async function readBoundedText(
  response: Response,
  maxBytes: number,
): Promise<string> {
  return new TextDecoder().decode(await readBoundedBody(response, maxBytes));
}
