import { createHash } from "node:crypto";

/** Keep 720p VOD media playlists. Signed segment URLs often make them 100–250KB. */
export const PROBED_PLAYLIST_MAX_BYTES = 512_000;
const MAX_ENTRIES = 48;
const TTL_MS = 15_000;

type PlaylistEntry = { body: string; expiresAt: number };

// Next can load the probe and play routes in separate module bundles.
const processState = globalThis as typeof globalThis & {
  nyumatflixProbedHlsPlaylists?: Map<string, PlaylistEntry>;
};
const playlists = (processState.nyumatflixProbedHlsPlaylists ??= new Map());

function playlistKey(url: string, referer?: string, cookies?: string): string {
  return createHash("sha256")
    .update(JSON.stringify([url, referer, cookies]))
    .digest("hex");
}

export function rememberProbedHlsPlaylist(
  url: string,
  referer: string | undefined,
  cookies: string | undefined,
  body: string,
): void {
  if (
    !body.trimStart().startsWith("#EXTM3U") ||
    Buffer.byteLength(body) > PROBED_PLAYLIST_MAX_BYTES ||
    !/^#EXT-X-(?:STREAM-INF:|ENDLIST\s*$)/m.test(body)
  ) {
    return;
  }

  const key = playlistKey(url, referer, cookies);
  playlists.delete(key);
  playlists.set(key, { body, expiresAt: Date.now() + TTL_MS });
  if (playlists.size > MAX_ENTRIES) {
    const oldest = playlists.keys().next();
    if (!oldest.done) playlists.delete(oldest.value);
  }
}

export function takeProbedHlsPlaylist(
  url: string,
  referer?: string,
  cookies?: string,
): string | undefined {
  const key = playlistKey(url, referer, cookies);
  const entry = playlists.get(key);
  if (!entry) return;
  if (entry.expiresAt <= Date.now()) {
    playlists.delete(key);
    return;
  }
  return entry.body;
}
