import { compareSpokenAudioMenu } from "@/lib/scrape/spoken-audio";
import type { TsAudioTrack } from "@/lib/scrape/ts-audio-tracks";
import {
  tsAudioTrackIsEnglish,
  tsAudioTrackLabel,
} from "@/lib/scrape/ts-audio-labels";

export const NF_AUDIO_QUERY = "nf_audio";

const AUDIO_PID_MIN = 1;
const AUDIO_PID_MAX = 8191;
const IMAGE_SEGMENT_EXTENSION = /\.(?:jpg|jpeg|png|webp|gif|avif)$/i;
const PLAY_TOKEN_PATTERN = /\/api\/scrape\/play\/([^/?#]+)/;
/**
 * The play proxy renames disguised media to segment.ts. The upstream URL
 * stays in the unsigned token body (body~signature).
 */
const DISGUISED_UPSTREAM =
  /\/hls_mps\/|\.(?:html|htm|jpg|jpeg|js|css|txt|png|webp|gif|avif|ico|pict)(?:[?#]|$)/i;

const isAbsoluteHttpUrl = (value: string): boolean => {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
};

const parseAudioPid = (raw: string): number | null => {
  const trimmed = raw.trim();
  if (!/^[0-9]+$/.test(trimmed)) return null;
  const pid = Number(trimmed);
  if (!Number.isSafeInteger(pid) || String(pid) !== trimmed) return null;
  if (pid < AUDIO_PID_MIN || pid > AUDIO_PID_MAX) return null;
  return pid;
};

const beforeFragment = (uri: string): { head: string; hash: string } => {
  const hashAt = uri.indexOf("#");
  if (hashAt < 0) return { head: uri, hash: "" };
  return { head: uri.slice(0, hashAt), hash: uri.slice(hashAt) };
};

const pathBeforeQuery = (uri: string): string => {
  const { head } = beforeFragment(uri);
  const queryAt = head.indexOf("?");
  return queryAt >= 0 ? head.slice(0, queryAt) : head;
};

const setAudioQuery = (uri: string, pid: number): string => {
  const { head, hash } = beforeFragment(uri);
  const queryAt = head.indexOf("?");
  const path = queryAt >= 0 ? head.slice(0, queryAt) : head;
  const query = queryAt >= 0 ? head.slice(queryAt + 1) : "";
  const parts = query.length === 0 ? [] : query.split("&");
  let replaced = false;
  const next: string[] = [];

  for (const part of parts) {
    if (!part) continue;
    const eq = part.indexOf("=");
    const name = eq >= 0 ? part.slice(0, eq) : part;
    if (name !== NF_AUDIO_QUERY) {
      next.push(part);
      continue;
    }
    if (replaced) continue;
    replaced = true;
    next.push(`${NF_AUDIO_QUERY}=${pid}`);
  }

  if (!replaced) next.push(`${NF_AUDIO_QUERY}=${pid}`);
  return `${path}?${next.join("&")}${hash}`;
};

const withAudioPid = (url: string, pid: number): string => {
  const trimmed = url.trim();
  if (!isAbsoluteHttpUrl(trimmed)) return setAudioQuery(trimmed, pid);
  const parsed = new URL(trimmed);
  parsed.searchParams.set(NF_AUDIO_QUERY, String(pid));
  return parsed.toString();
};

const resolvedWithAudioPid = (
  uri: string,
  playlistUrl: string,
  pid: number,
): string => {
  try {
    const resolved = new URL(uri, playlistUrl);
    resolved.searchParams.set(NF_AUDIO_QUERY, String(pid));
    return resolved.toString();
  } catch {
    return setAudioQuery(uri, pid);
  }
};

const quotedAttr = (value: string): string =>
  `"${value.replace(/[\r\n"]/g, "")}"`;

const firstPlaylistUri = (playlist: string): string | null => {
  for (const rawLine of playlist.split("\n")) {
    const line = rawLine.replace(/\r$/, "").trim();
    if (!line || line.startsWith("#")) continue;
    return line;
  }
  return null;
};

const decodeBase64Url = (token: string): string | null => {
  try {
    const base64 = token.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return new TextDecoder().decode(bytes);
  } catch {
    return null;
  }
};

/** Upstream URL stored in a play-proxy token. Signature is not checked. */
export const upstreamUrlFromPlayToken = (value: string): string | null => {
  const token = value.match(PLAY_TOKEN_PATTERN)?.[1];
  if (!token) return null;
  const separator = token.lastIndexOf("~");
  const body = separator > 0 ? token.slice(0, separator) : token;
  const decoded = decodeBase64Url(body);
  if (!decoded) return null;
  try {
    const parsed = JSON.parse(decoded) as { url?: unknown };
    return typeof parsed.url === "string" ? parsed.url : null;
  } catch {
    return null;
  }
};

const disguisedUpstream = (value: string): boolean =>
  DISGUISED_UPSTREAM.test(value);

export const inbandAudioPidFromUrl = (url: string): number | null => {
  const { head } = beforeFragment(url);
  const queryAt = head.indexOf("?");
  if (queryAt < 0) return null;
  const raw = new URLSearchParams(head.slice(queryAt + 1)).get(NF_AUDIO_QUERY);
  if (raw == null) return null;
  return parseAudioPid(raw);
};

/**
 * hls_mps and image-named segments are MPEG-TS. Several spoken languages
 * share one file, and the first AAC PID is often not English.
 */
export const isDisguisedInbandSegmentUrl = (uri: string): boolean => {
  if (
    uri.includes("/hls_mps/") ||
    IMAGE_SEGMENT_EXTENSION.test(pathBeforeQuery(uri))
  ) {
    return true;
  }
  const upstream = upstreamUrlFromPlayToken(uri);
  return upstream != null && disguisedUpstream(upstream);
};

export const shouldSniffInbandAudio = (
  playlist: string,
  playlistUrl?: string,
): boolean => {
  if (!playlist.includes("#EXTM3U") || !playlist.includes("#EXTINF")) {
    return false;
  }
  if (
    playlist.includes("#EXT-X-STREAM-INF") ||
    playlist.includes("#EXT-X-MEDIA")
  ) {
    return false;
  }

  const uri = firstPlaylistUri(playlist);
  if (uri && isDisguisedInbandSegmentUrl(uri)) return true;
  return playlistUrl != null && isDisguisedInbandSegmentUrl(playlistUrl);
};

export const buildInbandAudioMaster = (
  mediaPlaylistUrl: string,
  tracks: readonly TsAudioTrack[],
): string | null => {
  const spoken = tracks.filter(
    (track): track is TsAudioTrack & { lang: string } => track.lang != null,
  );
  const fallback = spoken[0];
  if (spoken.length < 2 || !fallback) return null;

  const defaultTrack =
    spoken.find((track) => tsAudioTrackIsEnglish(track.lang)) ?? fallback;
  const ordered = [...spoken].sort((left, right) =>
    compareSpokenAudioMenu(
      left.lang,
      tsAudioTrackLabel(left.lang),
      right.lang,
      tsAudioTrackLabel(right.lang),
    ),
  );
  const lines = ["#EXTM3U"];

  for (const track of ordered) {
    const uri = withAudioPid(mediaPlaylistUrl, track.pid);
    const isDefault = track === defaultTrack;
    lines.push(
      [
        "#EXT-X-MEDIA:TYPE=AUDIO",
        'GROUP-ID="audio"',
        `NAME=${quotedAttr(tsAudioTrackLabel(track.lang))}`,
        `LANGUAGE=${quotedAttr(track.lang)}`,
        `DEFAULT=${isDefault ? "YES" : "NO"}`,
        "AUTOSELECT=YES",
        `URI=${quotedAttr(uri)}`,
      ].join(","),
    );
  }

  // English stays the main variant so startup does not wait on alternate audio.
  lines.push('#EXT-X-STREAM-INF:BANDWIDTH=2000000,AUDIO="audio"');
  lines.push(withAudioPid(mediaPlaylistUrl, defaultTrack.pid));
  return `${lines.join("\n")}\n`;
};

export const rewriteMediaPlaylistAudioQuery = (
  playlist: string,
  playlistUrl: string,
  pid: number,
): string => {
  const base = playlistUrl.trim();
  const resolve = isAbsoluteHttpUrl(base);

  return playlist
    .split("\n")
    .map((rawLine) => {
      const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
      const trimmed = line.trim();
      if (!trimmed || trimmed.startsWith("#")) return line;
      return resolve
        ? resolvedWithAudioPid(trimmed, base, pid)
        : setAudioQuery(trimmed, pid);
    })
    .join("\n");
};
