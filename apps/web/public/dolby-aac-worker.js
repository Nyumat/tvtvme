let corePromise;

globalThis.onmessage = async ({ data: { input, args }, ports: [reply] }) => {
  try {
    corePromise ??= Promise.resolve().then(() => {
      const coreURL = new URL(
        "/api/scrape/dolby/ffmpeg-core.js",
        globalThis.location.href,
      );
      globalThis.importScripts(coreURL.href);
      const wasmURL = new URL("ffmpeg-core.wasm", coreURL).href;
      return globalThis.createFFmpegCore({
        mainScriptUrlOrBlob: `${coreURL.href}#${btoa(JSON.stringify({ wasmURL }))}`,
      });
    });

    const core = await corePromise;
    try {
      core.FS.writeFile("input.ts", new Uint8Array(input));
      core.setTimeout(5_000);
      if (core.exec(...args) !== 0) throw new Error("AAC conversion failed");

      const { buffer } = core.FS.readFile("output.ts");
      if (!buffer.byteLength) throw new Error("AAC conversion returned no data");
      reply.postMessage(buffer, [buffer]);
    } finally {
      for (const file of ["input.ts", "output.ts"]) {
        if (core.FS.analyzePath(file).exists) core.FS.unlink(file);
      }
      core.reset();
    }
  } catch {
    reply.postMessage(null);
  } finally {
    reply.close();
  }
};
