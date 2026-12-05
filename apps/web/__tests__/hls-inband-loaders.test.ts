import {
  LoadStats,
  M3U8Parser,
  type HlsConfig,
  type Loader,
  type LoaderCallbacks,
  type LoaderConfiguration,
  type LoaderContext,
  type LoaderResponse,
  type LoaderStats,
} from "hls.js";
import { describe, expect, it, vi } from "vitest";

import { createInbandAudioLoaders } from "@/lib/scrape/hls-inband-loaders";
import { buildMultiAudioTs } from "@/lib/scrape/ts-audio-fixture";
import { readTsAudioTracks } from "@/lib/scrape/ts-audio-tracks";
import { DOLBY_FALLBACK_HEADER } from "@/lib/scrape/vidrock-dolby";
import { transcodeDolbyInBrowser } from "@/lib/scrape/vidrock-dolby-browser";

vi.mock("@/lib/scrape/vidrock-dolby-browser", () => ({
  transcodeDolbyInBrowser: vi.fn(),
}));

const PLAYLIST_URL = "https://cdn.example/720/index.m3u8";
const SEGMENT_URL =
  "https://img.example/hls_mps/71833afd78ade2434da06215bc65a31de5a022d4/720/0.jpg";
const MEDIA_PLAYLIST = `#EXTM3U\n#EXTINF:4,\n${SEGMENT_URL}\n`;

class ScriptedLoader implements Loader<LoaderContext> {
  static handle:
    | ((
        context: LoaderContext,
        callbacks: LoaderCallbacks<LoaderContext>,
      ) => void)
    | null = null;

  static calls: LoaderContext[] = [];

  static dolbyFallback = false;

  stats: LoaderStats = new LoadStats();

  context: LoaderContext | null = null;

  constructor(_config: HlsConfig) {
    /* empty */
  }

  load(
    context: LoaderContext,
    _config: LoaderConfiguration,
    callbacks: LoaderCallbacks<LoaderContext>,
  ): void {
    this.context = context;
    ScriptedLoader.calls.push({ ...context });
    ScriptedLoader.handle?.(context, callbacks);
  }

  getResponseHeader(name: string): string | null {
    return ScriptedLoader.dolbyFallback && name === DOLBY_FALLBACK_HEADER
      ? "1"
      : null;
  }

  abort(): void {
    /* empty */
  }

  destroy(): void {
    /* empty */
  }
}

const hlsConfig = { loader: ScriptedLoader } as unknown as HlsConfig;
const loaderConfig = {} as LoaderConfiguration;

const succeed = (
  callbacks: LoaderCallbacks<LoaderContext>,
  context: LoaderContext,
  data: LoaderResponse["data"],
): void => {
  callbacks.onSuccess(
    { url: context.url, data, code: 200 },
    new LoadStats(),
    context,
    null,
  );
};

const concatBuffers = (parts: ArrayBuffer[]): Uint8Array => {
  const bytes = parts.map((part) => new Uint8Array(part));
  const length = bytes.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of bytes) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
};

const spokenTracks = (bytes: Uint8Array) =>
  readTsAudioTracks(bytes).map((track) => ({
    lang: track.lang,
    pid: track.pid,
  }));

const loadOneShot = (
  url: string,
  data: Uint8Array,
  options?: { preferredAudioLang?: string | null },
): Uint8Array => {
  const { fLoader } = options
    ? createInbandAudioLoaders(options)
    : createInbandAudioLoaders();
  const loader = new fLoader(hlsConfig);
  let body = new Uint8Array(0);

  ScriptedLoader.handle = (context, callbacks) => {
    succeed(callbacks, context, data.slice().buffer);
  };

  loader.load({ url } as never, loaderConfig, {
    onSuccess: (response) => {
      body = new Uint8Array(response.data as ArrayBuffer);
    },
    onError: () => {
      throw new Error("fragment error");
    },
    onTimeout: () => {
      throw new Error("fragment timeout");
    },
  });

  return body;
};

describe("in-band HLS loaders", () => {
  it.each([false, true])(
    "preserves progressive loading unless the server requests Dolby conversion (%s)",
    async (fallback) => {
      const original = new ArrayBuffer(4);
      const converted = new ArrayBuffer(8);
      const transcode = vi.mocked(transcodeDolbyInBrowser);
      transcode.mockClear();
      transcode.mockResolvedValue(converted);
      const progress = vi.fn();
      const { fLoader } = createInbandAudioLoaders();
      const loader = new fLoader(hlsConfig);
      ScriptedLoader.dolbyFallback = fallback;
      ScriptedLoader.handle = (context, callbacks) => {
        callbacks.onProgress?.(new LoadStats(), context, original, null);
        succeed(callbacks, context, new ArrayBuffer(0));
      };

      try {
        const response = await new Promise<LoaderResponse>(
          (resolve, reject) => {
            loader.load(
              { url: "/api/scrape/play/signed/asset.jpg?nf_dolby=1" } as never,
              loaderConfig,
              {
                onProgress: progress,
                onSuccess: resolve,
                onError: reject,
                onTimeout: () => reject(new Error("fragment timeout")),
              },
            );
          },
        );
        const output = fallback ? converted : original;
        expect(transcode).toHaveBeenCalledTimes(Number(fallback));
        expect(response.data).toEqual(
          fallback ? converted : new ArrayBuffer(0),
        );
        expect(progress).toHaveBeenCalledTimes(1);
        expect(progress).toHaveBeenCalledWith(
          expect.anything(),
          expect.anything(),
          output,
          null,
        );
      } finally {
        ScriptedLoader.dolbyFallback = false;
      }
    },
  );

  it("keeps only the English audio PID across progressive chunks", () => {
    const ts = buildMultiAudioTs();
    const { fLoader } = createInbandAudioLoaders();
    const loader = new fLoader(hlsConfig);
    const chunks: ArrayBuffer[] = [];
    let success: LoaderResponse["data"] | undefined;

    ScriptedLoader.calls = [];
    ScriptedLoader.handle = (context, callbacks) => {
      const mid = 100;
      callbacks.onProgress?.(
        new LoadStats(),
        context,
        ts.slice(0, mid).buffer,
        null,
      );
      callbacks.onProgress?.(
        new LoadStats(),
        context,
        ts.slice(mid).buffer,
        null,
      );
      succeed(callbacks, context, new ArrayBuffer(0));
    };

    loader.load(
      { url: `${PLAYLIST_URL}?nf_audio=260` } as never,
      loaderConfig,
      {
        onProgress: (_stats, _context, data) => {
          if (data instanceof ArrayBuffer) chunks.push(data);
        },
        onSuccess: (response) => {
          success = response.data;
        },
        onError: () => {
          throw new Error("fragment error");
        },
        onTimeout: () => {
          throw new Error("fragment timeout");
        },
      },
    );

    const tracks = readTsAudioTracks(concatBuffers(chunks));
    expect(tracks.map((track) => track.lang)).toEqual(["eng"]);
    expect(success).toBeInstanceOf(ArrayBuffer);
    expect((success as ArrayBuffer).byteLength).toBe(0);
  });

  it("filters a one-shot fragment when hls.js omits onProgress", () => {
    const ts = buildMultiAudioTs();
    const { fLoader } = createInbandAudioLoaders();
    const loader = new fLoader(hlsConfig);
    let body = new Uint8Array(0);

    ScriptedLoader.handle = (context, callbacks) => {
      succeed(callbacks, context, ts.slice().buffer);
    };

    loader.load(
      { url: "https://cdn.example/0.jpg?nf_audio=260" } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          body = new Uint8Array(response.data as ArrayBuffer);
        },
        onError: () => {
          throw new Error("fragment error");
        },
        onTimeout: () => {
          throw new Error("fragment timeout");
        },
      },
    );

    expect(readTsAudioTracks(body).map((track) => track.pid)).toEqual([0x104]);
  });

  it("sniffs the first disguised segment and publishes one rendition per PID", () => {
    const ts = buildMultiAudioTs();
    const { pLoader } = createInbandAudioLoaders();
    const loader = new pLoader(hlsConfig);
    let master = "";

    ScriptedLoader.calls = [];
    ScriptedLoader.handle = (context, callbacks) => {
      if (context.responseType === "arraybuffer") {
        succeed(callbacks, context, ts.slice().buffer);
        return;
      }
      succeed(callbacks, context, MEDIA_PLAYLIST);
    };

    loader.load(
      { url: PLAYLIST_URL, responseType: "text" } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          master = String(response.data);
        },
        onError: () => {
          throw new Error("playlist error");
        },
        onTimeout: () => {
          throw new Error("playlist timeout");
        },
      },
    );

    const sniff = ScriptedLoader.calls.find(
      (call) => call.responseType === "arraybuffer",
    );
    expect(sniff).toMatchObject({
      url: SEGMENT_URL,
      rangeStart: 0,
      rangeEnd: 8192,
    });

    const parsed = M3U8Parser.parseMasterPlaylist(master, PLAYLIST_URL);
    const audio =
      M3U8Parser.parseMasterPlaylistMedia(master, PLAYLIST_URL, parsed).AUDIO ??
      [];
    expect(audio.map((track) => track.lang)).toEqual([
      "eng",
      "tam",
      "tel",
      "hin",
    ]);
    expect(audio.find((track) => track.lang === "eng")?.default).toBe(true);
    expect(audio.some((track) => track.lang === "tam")).toBe(true);
    expect(parsed.levels[0]?.url).toContain("nf_audio=260");
  });

  it("rewrites a selected rendition playlist without sniffing it again", () => {
    const { pLoader } = createInbandAudioLoaders();
    const loader = new pLoader(hlsConfig);
    let playlist = "";

    ScriptedLoader.calls = [];
    ScriptedLoader.handle = (context, callbacks) => {
      if (context.responseType === "arraybuffer") {
        throw new Error("selected rendition must not sniff");
      }
      succeed(callbacks, context, MEDIA_PLAYLIST);
    };

    loader.load(
      {
        url: `${PLAYLIST_URL}?nf_audio=258`,
        responseType: "text",
      } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          playlist = String(response.data);
        },
        onError: () => {
          throw new Error("playlist error");
        },
        onTimeout: () => {
          throw new Error("playlist timeout");
        },
      },
    );

    expect(ScriptedLoader.calls).toHaveLength(1);
    expect(playlist).toContain(`${SEGMENT_URL}?nf_audio=258`);
    expect(playlist).not.toContain("#EXT-X-MEDIA");
  });

  it("retries a ranged sniff that is not a transport stream", () => {
    const ts = buildMultiAudioTs();
    const pngHead = Uint8Array.from([
      0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
    ]);
    const { pLoader } = createInbandAudioLoaders();
    const loader = new pLoader(hlsConfig);
    let master = "";

    ScriptedLoader.calls = [];
    ScriptedLoader.handle = (context, callbacks) => {
      if (context.responseType === "arraybuffer") {
        if (context.rangeEnd) {
          succeed(callbacks, context, pngHead.slice().buffer);
          return;
        }
        succeed(callbacks, context, ts.slice().buffer);
        return;
      }
      succeed(callbacks, context, MEDIA_PLAYLIST);
    };

    loader.load(
      { url: PLAYLIST_URL, responseType: "text" } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          master = String(response.data);
        },
        onError: () => {
          throw new Error("playlist error");
        },
        onTimeout: () => {
          throw new Error("playlist timeout");
        },
      },
    );

    const sniffs = ScriptedLoader.calls.filter(
      (call) => call.responseType === "arraybuffer",
    );
    expect(sniffs.map((call) => call.rangeEnd)).toEqual([8192, undefined]);
    expect(master).toContain("nf_audio=260");
    expect(master).toContain('LANGUAGE="eng"');
  });

  it("does not refetch when the ranged head already has one spoken language", () => {
    const ts = buildMultiAudioTs({ audioPids: [0x101], langs: ["hin"] });
    const { pLoader } = createInbandAudioLoaders();
    const loader = new pLoader(hlsConfig);
    let playlist = "";

    ScriptedLoader.calls = [];
    ScriptedLoader.handle = (context, callbacks) => {
      if (context.responseType === "arraybuffer") {
        succeed(callbacks, context, ts.slice().buffer);
        return;
      }
      succeed(callbacks, context, MEDIA_PLAYLIST);
    };

    loader.load(
      { url: PLAYLIST_URL, responseType: "text" } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          playlist = String(response.data);
        },
        onError: () => {
          throw new Error("playlist error");
        },
        onTimeout: () => {
          throw new Error("playlist timeout");
        },
      },
    );

    expect(
      ScriptedLoader.calls.filter(
        (call) => call.responseType === "arraybuffer",
      ),
    ).toHaveLength(1);
    expect(playlist).toBe(MEDIA_PLAYLIST);
  });

  it("starts a disguised multi-audio segment on english", () => {
    const ts = buildMultiAudioTs();
    const { fLoader } = createInbandAudioLoaders();
    const loader = new fLoader(hlsConfig);
    let body = new Uint8Array(0);
    const upstream =
      "https://img.hscow.com/hls_mps/7047aebe0ff57ab415638611021ace48fd1f769f/720/0.jpg?t=1";
    const token = Buffer.from(
      JSON.stringify({ url: upstream }),
      "utf8",
    ).toString("base64url");

    ScriptedLoader.handle = (context, callbacks) => {
      succeed(callbacks, context, ts.slice().buffer);
    };

    loader.load(
      {
        url: `/api/scrape/play/${token}~sig/segment.ts`,
      } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          body = new Uint8Array(response.data as ArrayBuffer);
        },
        onError: () => {
          throw new Error("fragment error");
        },
        onTimeout: () => {
          throw new Error("fragment timeout");
        },
      },
    );

    expect(readTsAudioTracks(body)[0]).toMatchObject({
      lang: "eng",
      pid: 0x104,
    });
  });

  it("starts a streamed disguised multi-audio segment on english", () => {
    const ts = buildMultiAudioTs();
    const { fLoader } = createInbandAudioLoaders();
    const loader = new fLoader(hlsConfig);
    const chunks: ArrayBuffer[] = [];

    ScriptedLoader.handle = (context, callbacks) => {
      const mid = 100;
      callbacks.onProgress?.(
        new LoadStats(),
        context,
        ts.slice(0, mid).buffer,
        null,
      );
      callbacks.onProgress?.(
        new LoadStats(),
        context,
        ts.slice(mid).buffer,
        null,
      );
      succeed(callbacks, context, new ArrayBuffer(0));
    };

    loader.load({ url: SEGMENT_URL } as never, loaderConfig, {
      onProgress: (_stats, _context, data) => {
        if (data instanceof ArrayBuffer) chunks.push(data);
      },
      onSuccess: () => undefined,
      onError: () => {
        throw new Error("fragment error");
      },
      onTimeout: () => {
        throw new Error("fragment timeout");
      },
    });

    expect(readTsAudioTracks(concatBuffers(chunks))[0]).toMatchObject({
      lang: "eng",
      pid: 0x104,
    });
  });

  it("keeps only english on a plain multi-audio transport stream", () => {
    const body = loadOneShot(
      "https://cdn.example/segment.ts",
      buildMultiAudioTs(),
    );

    expect(spokenTracks(body)).toEqual([{ lang: "eng", pid: 0x104 }]);
  });

  it("keeps only english when preferredAudioLang is en", () => {
    const body = loadOneShot(
      "https://cdn.example/segment.ts",
      buildMultiAudioTs(),
      { preferredAudioLang: "en" },
    );

    expect(spokenTracks(body)).toEqual([{ lang: "eng", pid: 0x104 }]);
  });

  it("leaves a plain transport stream with one spoken language on that language", () => {
    const body = loadOneShot(
      "https://cdn.example/segment.ts",
      buildMultiAudioTs({ audioPids: [0x101], langs: ["hin"] }),
    );

    expect(spokenTracks(body)).toEqual([{ lang: "hin", pid: 0x101 }]);
  });

  it("does not rewrite a plain fragment that does not start with 0x47", () => {
    const ts = buildMultiAudioTs();
    const original = new Uint8Array(ts.byteLength + 1);
    original[0] = 0x00;
    original.set(ts, 1);

    const body = loadOneShot("https://cdn.example/segment.ts", original);

    expect(body).toEqual(original);
  });

  it.each([
    [257, { lang: "hin", pid: 0x101 }],
    [260, { lang: "eng", pid: 0x104 }],
  ] as const)("keeps nf_audio=%s on a plain transport stream", (pid, track) => {
    const body = loadOneShot(
      `https://cdn.example/segment.ts?nf_audio=${pid}`,
      buildMultiAudioTs(),
    );

    expect(spokenTracks(body)).toEqual([track]);
  });

  it("keeps japanese when preferredAudioLang is ja", () => {
    const body = loadOneShot(
      "https://cdn.example/segment.ts",
      buildMultiAudioTs({ audioPids: [0x101, 0x102], langs: ["hin", "jpn"] }),
      { preferredAudioLang: "ja" },
    );

    expect(spokenTracks(body)).toEqual([{ lang: "jpn", pid: 0x102 }]);
  });

  it("keeps hindi when preferredAudioLang is hi", () => {
    const body = loadOneShot(
      "https://cdn.example/segment.ts",
      buildMultiAudioTs(),
      { preferredAudioLang: "hi" },
    );

    expect(spokenTracks(body)).toEqual([{ lang: "hin", pid: 0x101 }]);
  });

  it("keeps english when the preferred language is missing", () => {
    const body = loadOneShot(
      "https://cdn.example/segment.ts",
      buildMultiAudioTs(),
      { preferredAudioLang: "ja" },
    );

    expect(spokenTracks(body)).toEqual([{ lang: "eng", pid: 0x104 }]);
  });

  it("starts a multi-audio nf_dolby segment on english", () => {
    const ts = buildMultiAudioTs();
    const { fLoader } = createInbandAudioLoaders();
    const loader = new fLoader(hlsConfig);
    let body = new Uint8Array(0);

    ScriptedLoader.handle = (context, callbacks) => {
      succeed(callbacks, context, ts.slice().buffer);
    };

    loader.load(
      {
        url: "/api/scrape/play/signed/segment.ts?nf_dolby=1",
      } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          body = new Uint8Array(response.data as ArrayBuffer);
        },
        onError: () => {
          throw new Error("fragment error");
        },
        onTimeout: () => {
          throw new Error("fragment timeout");
        },
      },
    );

    expect(readTsAudioTracks(body).map((track) => track.lang)).toEqual(["eng"]);
    expect(readTsAudioTracks(body).map((track) => track.pid)).toEqual([0x104]);
  });

  it("starts a streamed multi-audio nf_dolby segment on english", () => {
    const ts = buildMultiAudioTs();
    const { fLoader } = createInbandAudioLoaders();
    const loader = new fLoader(hlsConfig);
    const chunks: ArrayBuffer[] = [];

    ScriptedLoader.handle = (context, callbacks) => {
      callbacks.onProgress?.(new LoadStats(), context, ts.slice().buffer, null);
      succeed(callbacks, context, new ArrayBuffer(0));
    };

    loader.load(
      {
        url: "/api/scrape/play/signed/segment.ts?nf_dolby=1",
      } as never,
      loaderConfig,
      {
        onProgress: (_stats, _context, data) => {
          if (data instanceof ArrayBuffer) chunks.push(data);
        },
        onSuccess: () => undefined,
        onError: () => {
          throw new Error("fragment error");
        },
        onTimeout: () => {
          throw new Error("fragment timeout");
        },
      },
    );

    expect(readTsAudioTracks(concatBuffers(chunks))[0]).toMatchObject({
      lang: "eng",
      pid: 0x104,
    });
  });

  it("keeps an explicit hindi selection on a multi-audio nf_dolby segment", () => {
    const ts = buildMultiAudioTs();
    const { fLoader } = createInbandAudioLoaders();
    const loader = new fLoader(hlsConfig);
    let body = new Uint8Array(0);

    ScriptedLoader.handle = (context, callbacks) => {
      succeed(callbacks, context, ts.slice().buffer);
    };

    loader.load(
      {
        url: "/api/scrape/play/signed/segment.ts?nf_dolby=1&nf_audio=257",
      } as never,
      loaderConfig,
      {
        onSuccess: (response) => {
          body = new Uint8Array(response.data as ArrayBuffer);
        },
        onError: () => {
          throw new Error("fragment error");
        },
        onTimeout: () => {
          throw new Error("fragment timeout");
        },
      },
    );

    expect(readTsAudioTracks(body)[0]).toMatchObject({
      lang: "hin",
      pid: 0x101,
    });
  });
});
