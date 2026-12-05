import type { Browser, BrowserContext, Page } from "playwright";

const HEXA_CAP_SITE_ENDPOINT = "https://cap.hexa.su/15d2cf0395/";
const HEXA_ORIGIN = "https://hexa.su/";
const WASM_ORIGIN = "https://theemoviedb.hexa.su";

const scrapeProxyUrl = (): string | undefined => {
  const url = process.env.SCRAPE_PROXY_URL?.trim();
  return url || undefined;
};

/** Cap.js detects headless Chromium; headed mode is required for live solves. */
const hexaPlaywrightHeadless = (): boolean =>
  process.env.HEXA_PLAYWRIGHT_HEADLESS === "1";

/** Playwright `evaluate` expression (async IIFE; string form avoids Vitest rewriting import). */
const buildDecryptExpression = (payload: {
  encrypted: string;
  apiKey: string;
  wasmOrigin: string;
}): string => `(async () => {
  const payload = ${JSON.stringify(payload)};
  const origin = payload.wasmOrigin;
  const { default: init, process_img_data } = await import(
    origin + "/assets/wasm/img_data.js"
  );
  if (!globalThis.__hexaWasmReady) {
    await init({ module_or_path: origin + "/assets/wasm/img_data_bg.wasm" });
    globalThis.__hexaWasmReady = true;
  }
  return await process_img_data(payload.encrypted.trim(), payload.apiKey);
})()`;

const buildCapSolveExpression = (capEndpoint: string): string =>
  `(async () => {
  let endpoint = ${JSON.stringify(capEndpoint)};
  if (!endpoint.endsWith("/")) endpoint += "/";
  if (typeof window.Cap !== "function") {
    throw new Error("Hexa Cap solve failed: Cap.js not loaded");
  }
  const solveOnce = async () => {
    const cap = new window.Cap({ apiEndpoint: endpoint });
    return cap.solve();
  };
  let solved = await solveOnce();
  for (let attempt = 0; attempt < 3 && (!solved?.success || !solved.token); attempt++) {
    await new Promise((r) => setTimeout(r, 1500));
    solved = await solveOnce();
  }
  if (!solved?.success || !solved.token) {
    const detail =
      solved && typeof solved === "object"
        ? JSON.stringify(solved)
        : String(solved);
    throw new Error("Hexa Cap solve failed: " + detail);
  }
  return solved.token;
})()`;

type HexaWasmSession = {
  context: BrowserContext;
  page: Page;
  ready: Promise<void>;
};

let sessionPromise: Promise<HexaWasmSession> | null = null;
let browserPromise: Promise<Browser> | null = null;

const launchBrowser = (): Promise<Browser> => {
  browserPromise ??= import("playwright").then(({ chromium }) =>
    chromium.launch({
      headless: hexaPlaywrightHeadless(),
      args: ["--disable-blink-features=AutomationControlled"],
    }),
  );
  return browserPromise;
};

const createSession = async (): Promise<HexaWasmSession> => {
  const browser = await launchBrowser();
  const proxyUrl = scrapeProxyUrl();
  const context = await browser.newContext({
    userAgent:
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36",
    ...(proxyUrl ? { proxy: { server: proxyUrl } } : {}),
  });
  await context.addInitScript(() => {
    Object.defineProperty(navigator, "webdriver", {
      get: () => undefined,
    });
  });

  const page = await context.newPage();
  await page.goto(HEXA_ORIGIN, {
    waitUntil: "networkidle",
    timeout: 90_000,
  });
  await page.addScriptTag({
    url: "https://cdn.jsdelivr.net/npm/@cap.js/widget@0.1.56/cap.min.js",
  });
  await page.waitForFunction(() => typeof window.Cap === "function", {
    timeout: 30_000,
  });

  const ready = Promise.resolve();
  return { context, page, ready };
};

const getSession = (): Promise<HexaWasmSession> => {
  sessionPromise ??= createSession();
  return sessionPromise;
};

export const resetHexaWasmSessionForTests = async (): Promise<void> => {
  if (sessionPromise) {
    const session = await sessionPromise.catch(() => null);
    await session?.context.close().catch(() => undefined);
  }
  sessionPromise = null;
  if (browserPromise) {
    const browser = await browserPromise.catch(() => null);
    await browser?.close().catch(() => undefined);
  }
  browserPromise = null;
};

/** Cap.js redeem token for `X-Cap-Token` (cap.hexa.su). */
export async function encHexaCapToken(init?: {
  signal?: AbortSignal;
}): Promise<string> {
  init?.signal?.throwIfAborted();

  const maxAttempts = 3;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    try {
      const { page, ready } = await getSession();
      await ready;
      init?.signal?.throwIfAborted();
      return await page.evaluate(
        buildCapSolveExpression(HEXA_CAP_SITE_ENDPOINT),
      );
    } catch (error) {
      await resetHexaWasmSessionForTests();
      if (attempt === maxAttempts - 1) {
        throw error;
      }
    }
  }

  throw new Error("Hexa Cap solve failed");
}

/** Decrypt TMDB `/images` ciphertext using theemoviedb.hexa.su WASM (`process_img_data`). */
export async function decryptHexaViaWasm(
  encryptedBase64: string,
  apiKeyHex: string,
  init?: { signal?: AbortSignal },
): Promise<string> {
  const { page, ready } = await getSession();
  await ready;
  init?.signal?.throwIfAborted();

  return page.evaluate(
    buildDecryptExpression({
      encrypted: encryptedBase64,
      apiKey: apiKeyHex,
      wasmOrigin: WASM_ORIGIN,
    }),
  );
}
