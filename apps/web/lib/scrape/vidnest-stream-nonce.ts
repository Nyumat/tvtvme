import { createHash, randomBytes, webcrypto } from "node:crypto";

import { decodeVidnestPayload } from "./vidnest-crypto";
import { notifyVidnestCipherRotated } from "./vidnest-rotation-notify";
import type { VidNestPayload } from "./vidnest-shared";

/**
 * Client-exposed VidNest player secrets (AES-GCM), read from
 * VIDNEST_STREAM_CIPHER_SECRETS as a comma-separated list. Newest first.
 * Older secrets stay so saved fixtures still decrypt. Unset means VidNest v2
 * envelopes fail to decode and the provider reports no source.
 */
export const getVidnestStreamCipherSecrets = (): string[] =>
  (process.env.VIDNEST_STREAM_CIPHER_SECRETS ?? "")
    .split(",")
    .map((secret) => secret.trim())
    .filter(Boolean);

export const VIDNEST_NEW_API_ORIGIN = "https://promox.vidnest.fun";

const base64UrlEncode = (bytes: Uint8Array): string =>
  Buffer.from(bytes)
    .toString("base64")
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/u, "");

const base64UrlDecode = (encoded: string): Uint8Array => {
  let normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
  while (normalized.length % 4 !== 0) {
    normalized += "=";
  }
  return new Uint8Array(Buffer.from(normalized, "base64"));
};

export const generateVidnestStreamNonce = (): string =>
  base64UrlEncode(randomBytes(16));

const isVidnestNewApiUrl = (url: string): boolean => {
  try {
    const parsed = new URL(url);
    return parsed.origin === VIDNEST_NEW_API_ORIGIN;
  } catch {
    return url.startsWith("/");
  }
};

/** Mirrors VidNest `withStreamNonceUrl` — required for VidNest resolver APIs. */
export const appendVidnestStreamNonce = (url: string): string => {
  if (!isVidnestNewApiUrl(url)) {
    return url;
  }

  const separator = url.includes("?") ? "&" : "?";
  return `${url}${separator}_n=${encodeURIComponent(generateVidnestStreamNonce())}`;
};

const importVidnestStreamCipherKey = async (nonce: string, secret: string) => {
  const material = createHash("sha256").update(`${nonce}|${secret}`).digest();
  return webcrypto.subtle.importKey("raw", material, "AES-GCM", false, [
    "decrypt",
  ]);
};

const decryptVidnestV2PayloadWithSecret = async (
  cipherText: string,
  nonce: string,
  secret: string,
): Promise<unknown> => {
  const key = await importVidnestStreamCipherKey(nonce, secret);
  const bytes = base64UrlDecode(cipherText);
  const iv = bytes.slice(0, 12);
  const encrypted = bytes.slice(12);
  const plain = await webcrypto.subtle.decrypt(
    { name: "AES-GCM", iv },
    key,
    encrypted,
  );
  const decoded = new TextDecoder().decode(plain);
  try {
    return JSON.parse(decoded) as unknown;
  } catch {
    return decoded;
  }
};

export const decryptVidnestV2Payload = async (
  cipherText: string,
  nonce: string,
): Promise<unknown> => {
  const secrets = getVidnestStreamCipherSecrets();
  if (secrets.length === 0) {
    throw new Error("VidNest stream cipher secrets are not configured");
  }
  let lastError: unknown;
  for (const secret of secrets) {
    try {
      return await decryptVidnestV2PayloadWithSecret(cipherText, nonce, secret);
    } catch (error) {
      lastError = error;
    }
  }
  notifyVidnestCipherRotated();
  throw lastError instanceof Error
    ? lastError
    : new Error("VidNest stream decrypt failed");
};

type VidnestApiEnvelope = {
  data?: string;
  v?: number;
  d?: string;
  n?: string;
};

export const parseVidnestApiBody = async (
  body: string,
): Promise<VidNestPayload | null> => {
  try {
    const envelope = JSON.parse(body) as VidnestApiEnvelope;

    if (envelope.v === 2 && envelope.d && envelope.n) {
      const decrypted = await decryptVidnestV2Payload(envelope.d, envelope.n);
      if (!decrypted || typeof decrypted !== "object") {
        return null;
      }
      return decrypted as VidNestPayload;
    }

    if (!envelope.data) {
      return null;
    }

    return JSON.parse(decodeVidnestPayload(envelope.data)) as VidNestPayload;
  } catch {
    return null;
  }
};
