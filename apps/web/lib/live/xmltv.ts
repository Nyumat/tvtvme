import { gunzipSync } from "node:zlib";

import { normalizeGuideName } from "@/lib/live/guide-utils";
import { dedupeLivePrograms, GUIDE_HORIZON_MS } from "@/lib/live/program-guide";
import { liveUpstreamDispatcherInit } from "@/lib/live/upstream-dispatcher";
import type { LiveProgram } from "@/lib/live/types";
import { PRODUCT_USER_AGENT } from "@/lib/scrape/upstream-headers";

const EPG_CACHE_TTL_MS = 30 * 60_000;
const EPG_FETCH_TIMEOUT_MS = 20_000;
const EPG_MAX_BYTES = 8_000_000;
const EPG_MAX_UNCOMPRESSED_BYTES = 45_000_000;
const EPG_MAX_PROGRAMS_PER_CHANNEL = 60;
const EPG_DESCRIPTION_LIMIT = 240;
const PAST_PROGRAM_GRACE_MS = 2 * 60 * 60_000;

export type XmltvGuide = {
  byId: Map<string, LiveProgram[]>;
  byName: Map<string, LiveProgram[]>;
};

type CachedGuide = {
  guide: XmltvGuide;
  expiresAt: number;
};

const cachedGuides = new Map<string, CachedGuide>();
const inFlightGuides = new Map<string, Promise<XmltvGuide | null>>();

const decodeXml = (value: string) =>
  value
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/&#(\d+);/g, (_, digits: string) =>
      String.fromCodePoint(Number(digits)),
    )
    .replace(/&#x([0-9a-f]+);/gi, (_, digits: string) =>
      String.fromCodePoint(Number.parseInt(digits, 16)),
    )
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();

const readAttributes = (tag: string) => {
  const attributes = new Map<string, string>();

  for (const match of tag.matchAll(/([a-zA-Z:-]+)="([^"]*)"/g)) {
    attributes.set(match[1].toLowerCase(), match[2]);
  }

  return attributes;
};

const childText = (body: string, tag: string) => {
  const start = body.indexOf(`<${tag}`);

  if (start === -1) {
    return null;
  }

  const tagEnd = body.indexOf(">", start);

  if (tagEnd === -1) {
    return null;
  }

  const close = `</${tag}>`;
  const end = body.indexOf(close, tagEnd);

  if (end === -1) {
    return null;
  }

  const text = decodeXml(body.slice(tagEnd + 1, end));
  return text || null;
};

export const parseXmltvTime = (value: string) => {
  const match =
    /^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\s*([+-])(\d{2})(\d{2}))?$/.exec(
      value.trim(),
    );

  if (!match) {
    return Number.NaN;
  }

  const utc = Date.UTC(
    Number(match[1]),
    Number(match[2]) - 1,
    Number(match[3]),
    Number(match[4]),
    Number(match[5]),
    Number(match[6]),
  );
  const sign = match[7] === "-" ? -1 : 1;
  const offsetMinutes =
    match[8] === undefined
      ? 0
      : sign * (Number(match[8]) * 60 + Number(match[9]));

  return utc - offsetMinutes * 60_000;
};

const collectElements = (xml: string, tag: string) => {
  const open = `<${tag}`;
  const close = `</${tag}>`;
  const elements: Array<{ attributes: Map<string, string>; body: string }> = [];
  let cursor = 0;

  while (cursor < xml.length) {
    const start = xml.indexOf(open, cursor);

    if (start === -1) {
      break;
    }

    const tagEnd = xml.indexOf(">", start);

    if (tagEnd === -1) {
      break;
    }

    if (xml[tagEnd - 1] === "/") {
      cursor = tagEnd + 1;
      continue;
    }

    const end = xml.indexOf(close, tagEnd);

    if (end === -1) {
      break;
    }

    elements.push({
      attributes: readAttributes(xml.slice(start, tagEnd)),
      body: xml.slice(tagEnd + 1, end),
    });
    cursor = end + close.length;
  }

  return elements;
};

export const parseXmltv = (xml: string, now = Date.now()): XmltvGuide => {
  const horizonEnd = now + GUIDE_HORIZON_MS;
  const earliest = now - PAST_PROGRAM_GRACE_MS;
  const namesById = new Map<string, string[]>();

  for (const channel of collectElements(xml, "channel")) {
    const id = channel.attributes.get("id");

    if (!id) {
      continue;
    }

    const names = [
      ...channel.body.matchAll(
        /<display-name\b[^>]*>([\s\S]*?)<\/display-name>/gi,
      ),
    ]
      .map((match) => decodeXml(match[1] ?? ""))
      .filter(Boolean);
    namesById.set(id, names);
  }

  const byId = new Map<string, LiveProgram[]>();

  for (const programme of collectElements(xml, "programme")) {
    const channelId = programme.attributes.get("channel");
    const startsAt = parseXmltvTime(programme.attributes.get("start") ?? "");
    const endsAt = parseXmltvTime(programme.attributes.get("stop") ?? "");
    const title = childText(programme.body, "title");

    if (
      !channelId ||
      !title ||
      !Number.isFinite(startsAt) ||
      !Number.isFinite(endsAt) ||
      endsAt <= startsAt ||
      endsAt <= earliest ||
      startsAt >= horizonEnd
    ) {
      continue;
    }

    const episodeTitle = childText(programme.body, "sub-title");
    const description = childText(programme.body, "desc");
    const programs = byId.get(channelId) ?? [];
    programs.push({
      id: `${channelId}-${startsAt}`,
      title,
      startsAt: new Date(startsAt).toISOString(),
      endsAt: new Date(endsAt).toISOString(),
      episodeTitle:
        episodeTitle && episodeTitle !== title ? episodeTitle : null,
      description: description
        ? description.slice(0, EPG_DESCRIPTION_LIMIT)
        : null,
    });
    byId.set(channelId, programs);
  }

  for (const [channelId, listed] of byId) {
    const programs = [...dedupeLivePrograms(listed)].sort((left, right) =>
      left.startsAt.localeCompare(right.startsAt),
    );
    byId.set(
      channelId,
      programs.length > EPG_MAX_PROGRAMS_PER_CHANNEL
        ? programs.slice(0, EPG_MAX_PROGRAMS_PER_CHANNEL)
        : programs,
    );
  }

  const nameOwners = new Map<string, string>();
  const ambiguousNames = new Set<string>();

  for (const [id, names] of namesById) {
    if (!byId.get(id)?.length) {
      continue;
    }

    for (const name of names) {
      const key = normalizeGuideName(name);

      if (key.length < 3) {
        continue;
      }

      const owner = nameOwners.get(key);

      if (owner && owner !== id) {
        ambiguousNames.add(key);
        continue;
      }

      nameOwners.set(key, id);
    }
  }

  const byName = new Map<string, LiveProgram[]>();

  for (const [key, id] of nameOwners) {
    if (ambiguousNames.has(key)) {
      continue;
    }

    const programs = byId.get(id);

    if (programs?.length) {
      byName.set(key, programs);
    }
  }

  return { byId, byName };
};

const emptyGuide = (): XmltvGuide => ({
  byId: new Map(),
  byName: new Map(),
});

const decodeGuideBody = (bytes: Uint8Array, url: string) => {
  const zipped = bytes[0] === 0x1f && bytes[1] === 0x8b;
  const xmlBytes = zipped ? gunzipSync(bytes) : bytes;

  if (xmlBytes.byteLength > EPG_MAX_UNCOMPRESSED_BYTES) {
    throw new Error(`EPG ${url} is too large`);
  }

  return new TextDecoder().decode(xmlBytes);
};

export const loadXmltvGuide = async (
  url: string,
): Promise<XmltvGuide | null> => {
  const cached = cachedGuides.get(url);

  if (cached && cached.expiresAt > Date.now()) {
    return cached.guide;
  }

  const pending = inFlightGuides.get(url);

  if (pending) {
    return pending;
  }

  const request = (async () => {
    try {
      const response = await fetch(url, {
        cache: "no-store",
        headers: {
          Accept: "application/xml, text/xml, application/gzip, */*",
          "User-Agent": PRODUCT_USER_AGENT,
        },
        signal: AbortSignal.timeout(EPG_FETCH_TIMEOUT_MS),
        ...liveUpstreamDispatcherInit(),
      });

      if (!response.ok) {
        throw new Error(`EPG ${url} returned ${response.status}`);
      }

      const bytes = new Uint8Array(await response.arrayBuffer());

      if (bytes.byteLength > EPG_MAX_BYTES) {
        throw new Error(`EPG ${url} is too large`);
      }

      const guide = parseXmltv(decodeGuideBody(bytes, url));

      if (guide.byId.size === 0) {
        return emptyGuide();
      }

      cachedGuides.set(url, {
        guide,
        expiresAt: Date.now() + EPG_CACHE_TTL_MS,
      });
      return guide;
    } catch (error) {
      console.error("Failed to load EPG:", error);
      return null;
    }
  })().finally(() => {
    inFlightGuides.delete(url);
  });

  inFlightGuides.set(url, request);
  return request;
};

export const programsForGuideId = (
  guides: XmltvGuide[],
  tvgId: string | null,
) => {
  if (!tvgId) {
    return null;
  }

  const keys = [tvgId, tvgId.split("@")[0]].filter((key): key is string =>
    Boolean(key),
  );

  for (const guide of guides) {
    for (const key of keys) {
      const programs = guide.byId.get(key);

      if (programs?.length) {
        return programs;
      }
    }
  }

  return null;
};

export const programsForGuideName = (guides: XmltvGuide[], name: string) => {
  const key = normalizeGuideName(name);

  if (key.length < 3) {
    return null;
  }

  const matches = guides.flatMap((guide) => {
    const programs = guide.byName.get(key);
    return programs?.length ? [programs] : [];
  });

  return matches.length === 1 ? matches[0] : null;
};
