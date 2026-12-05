const XPASS_DATA_RESPONSE_PREFIX = "spv3-data-response|";
/**
 * Build stamp from the current player (`/static/MwkxhpxZvl.js`).
 * Key material is `spv3-data-response|<build>|<pathname>|<token>`.
 * The hostname and v2 embed binding from the old player are gone.
 */
export const XPASS_DATA_BUILD = "spv3-build-1787821613-50e5fc97c9dce367";

const XPASS_OBFUSCATOR_ALPHABET =
  "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789+/=";

/** Decoder for the obfuscator.io string table used by mainmini.js and the player. */
export const decodeXPassObfuscatedString = (input: string): string | null => {
  let decoded = "";
  let buffer = 0;
  let index = 0;
  for (let position = 0; position < input.length; position++) {
    const value = XPASS_OBFUSCATOR_ALPHABET.indexOf(input.charAt(position));
    if (value < 0) {
      continue;
    }
    buffer = index % 4 ? buffer * 64 + value : value;
    const emit = index++ % 4;
    if (emit) {
      decoded += String.fromCharCode(255 & (buffer >> ((-2 * index) & 6)));
    }
  }
  try {
    return decodeURIComponent(
      [...decoded]
        .map((char) => `%${char.charCodeAt(0).toString(16).padStart(2, "0")}`)
        .join(""),
    );
  } catch {
    return null;
  }
};

const decodedXPassLiterals = (source: string): string[] => {
  const decoded: string[] = [];
  for (const match of source.matchAll(/'([^'\\]{8,})'/g)) {
    const value = match[1] ? decodeXPassObfuscatedString(match[1]) : null;
    if (value) {
      decoded.push(value);
    }
  }
  return decoded;
};

export const extractXPassDataBuild = (playerSource: string): string | null =>
  decodedXPassLiterals(playerSource).find((value) =>
    value.startsWith("spv3-build-"),
  ) ?? null;

export const extractXPassPlayerScriptPath = (
  bootSource: string,
): string | null =>
  decodedXPassLiterals(bootSource).find((value) =>
    /^\/static\/[A-Za-z0-9]+\.js(?:\?|$)/.test(value),
  ) ?? null;

const XPASS_ALLOWED_HOSTS = new Set(["play.xpass.top", "play2.xpass.top"]);

export type XPassBackupServer = {
  id?: string;
  name?: string;
  url?: string;
  dl?: boolean;
};

export const extractXPassDataUrl = (html: string): string | null => {
  const match = html.match(/var dataUrl="([^"]+)"/);
  return match?.[1] ?? null;
};

export const decodeXPassBase64Url = (input: string): Uint8Array => {
  const normalized = input.replace(/-/g, "+").replace(/_/g, "/");
  const padding = "=".repeat((4 - (normalized.length % 4)) % 4);
  return Uint8Array.from(atob(`${normalized}${padding}`), (char) =>
    char.charCodeAt(0),
  );
};

/** Current player accepts any `payload.sig` whose sig is 64 hex and whose path is `/data/...`. */
export const isValidXPassDataToken = (
  token: string,
  hostname: string,
  dataPathname: string,
  _embedContext?: string,
): boolean => {
  if (
    !XPASS_ALLOWED_HOSTS.has(hostname) ||
    !dataPathname.startsWith("/data/")
  ) {
    return false;
  }

  const parts = token.split(".");
  const payloadPart = parts[0];
  const signaturePart = parts[1];
  if (
    parts.length !== 2 ||
    !payloadPart ||
    !signaturePart ||
    !/^[0-9a-f]{64}$/.test(signaturePart)
  ) {
    return false;
  }

  try {
    decodeXPassBase64Url(payloadPart);
    return true;
  } catch {
    return false;
  }
};

export const xpassDataKeyMaterial = (
  dataPathname: string,
  token: string,
  build: string = XPASS_DATA_BUILD,
): string => `${XPASS_DATA_RESPONSE_PREFIX}${build}|${dataPathname}|${token}`;

export const deriveXPassDataKey = async (
  dataPathname: string,
  token: string,
  build: string = XPASS_DATA_BUILD,
): Promise<Uint8Array> => {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode(xpassDataKeyMaterial(dataPathname, token, build)),
  );
  return new Uint8Array(digest);
};

export const decryptXPassDataResponse = async (
  encryptedBody: string,
  options: {
    hostname: string;
    dataPathname: string;
    token: string;
    embedContext: string;
    build?: string;
  },
): Promise<XPassBackupServer[]> => {
  const { hostname, dataPathname, token, embedContext, build } = options;

  if (!XPASS_ALLOWED_HOSTS.has(hostname)) {
    throw new Error("XPass data hostname is not allowed");
  }

  if (!dataPathname.includes("/data/")) {
    throw new Error("XPass data path is invalid");
  }

  if (!isValidXPassDataToken(token, hostname, dataPathname, embedContext)) {
    throw new Error("XPass data token is invalid or expired");
  }

  const key = await deriveXPassDataKey(dataPathname, token, build);
  const cryptoKey = await crypto.subtle.importKey(
    "raw",
    new Uint8Array(key),
    "AES-GCM",
    false,
    ["decrypt"],
  );

  const encrypted = decodeXPassBase64Url(encryptedBody.trim());
  if (encrypted.length <= 12) {
    throw new Error("XPass encrypted response is incomplete");
  }

  const iv = encrypted.slice(0, 12);
  const ciphertext = encrypted.slice(12);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    cryptoKey,
    ciphertext,
  );

  const payload = JSON.parse(new TextDecoder().decode(plain)) as unknown;
  if (!Array.isArray(payload)) {
    throw new Error("XPass decrypted payload is not a backup list");
  }

  return payload.filter(
    (entry): entry is XPassBackupServer =>
      typeof entry === "object" &&
      entry !== null &&
      typeof (entry as XPassBackupServer).url === "string",
  );
};

export const playlistPathsFromXPassBackups = (
  backups: XPassBackupServer[],
): string[] => {
  const paths: string[] = [];
  const seen = new Set<string>();

  for (const backup of backups) {
    const raw = backup.url?.replace(/^\//, "");
    if (!raw || !raw.includes("playlist.json") || seen.has(raw)) {
      continue;
    }
    seen.add(raw);
    paths.push(raw);
  }

  return paths;
};
