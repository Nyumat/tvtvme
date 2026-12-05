export const CAPTION_PROCESSOR_VERSION = "1";
export const MAX_CAPTION_BYTES = 8 * 1024 * 1024;
const MAX_CUES = 50_000;
const MAX_CUE_BYTES = 64 * 1024;
const MAX_METADATA_BYTES = 64 * 1024;

export type CaptionFormat = "vtt" | "srt" | "ass" | "unknown";
export type CaptionWarning =
  | "invalid-cues-skipped"
  | "unsafe-markup-removed"
  | "style-removed"
  | "ass-presentation-loss";
export type CaptionProcessingError =
  | "oversize"
  | "unsupported-format"
  | "invalid-content"
  | "no-usable-cues";
export type CaptionProcessingResult =
  | {
      ok: true;
      text: string;
      format: "vtt";
      inputCueCount: number;
      outputCueCount: number;
      removedCueCount: number;
      warnings: CaptionWarning[];
      version: string;
    }
  | { ok: false; error: CaptionProcessingError };

const byteLength = (text: string) => new TextEncoder().encode(text).byteLength;
const fail = (error: CaptionProcessingError): CaptionProcessingResult => ({
  ok: false,
  error,
});

function timestamp(value: string): number | null {
  const match = /^(?:(\d{2,}):)?(\d{2}):(\d{2})[.,](\d{3})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1] ?? 0);
  const minutes = Number(match[2]);
  const seconds = Number(match[3]);
  const result =
    ((hours * 60 + minutes) * 60 + seconds) * 1000 + Number(match[4]);
  return minutes < 60 && seconds < 60 && Number.isSafeInteger(result)
    ? result
    : null;
}

function visibleText(text: string): string {
  return text
    .replace(/<[^>]*>/g, "")
    .replace(
      /&(?:nbsp|amp|lt|gt|quot);/gi,
      (entity) =>
        ({
          "&nbsp;": " ",
          "&amp;": "&",
          "&lt;": "<",
          "&gt;": ">",
          "&quot;": '"',
        })[entity.toLowerCase()] ?? entity,
    )
    .replace(/&#(x[\da-f]+|\d+);/gi, (original, code: string) => {
      const number =
        code[0]?.toLowerCase() === "x"
          ? Number.parseInt(code.slice(1), 16)
          : Number(code);
      return number <= 0x10ffff && number >= 0
        ? String.fromCodePoint(number)
        : original;
    })
    .replace(/[\s\u200b-\u200d\ufeff]+/g, " ")
    .trim();
}

// Whole-cue matching prevents deleting dialogue merely mentioning a website.
const isPromotion = (text: string): boolean =>
  /^visit (?:https?:\/\/)?(?:www\.)?(?:[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\.)+[a-z]{2,}(?:\/)? to watch all sports livestream and highlights for free[.!]?$/i.test(
    visibleText(text),
  );

function safeMarkup(text: string): string {
  return text.replace(/<[^>]*>/g, (tag) => {
    if (
      /^<\/?(?:b|i|u|ruby|rt)>$/.test(tag) ||
      /^<\/?c(?:\.[\w-]+)*>$/.test(tag) ||
      /^<\/(?:v|lang)>$/.test(tag)
    )
      return tag;
    if (/^<(?:v|lang) [^<>\r\n]+>$/.test(tag)) return tag;
    if (/^<(?:\d{2,}:)?\d{2}:\d{2}\.\d{3}>$/.test(tag)) return tag;
    return "";
  });
}

function assToBlocks(input: string): string[] | null {
  let inEvents = false;
  let fields: string[] | null = null;
  const blocks: string[] = [];
  for (const line of input.split("\n")) {
    if (/^\[.*\]\s*$/.test(line)) {
      inEvents = /^\[Events\]\s*$/i.test(line);
      continue;
    }
    if (!inEvents) continue;
    if (/^Format:/i.test(line)) {
      fields = line
        .slice(line.indexOf(":") + 1)
        .split(",")
        .map((field) => field.trim().toLowerCase());
      continue;
    }
    if (!/^Dialogue:/i.test(line)) continue;
    if (
      !fields ||
      fields.at(-1) !== "text" ||
      !fields.includes("start") ||
      !fields.includes("end")
    )
      return null;
    const raw = line.slice(line.indexOf(":") + 1).trimStart();
    const parts = raw.split(",");
    if (parts.length < fields.length) {
      blocks.push("invalid");
      continue;
    }
    const assTime = (value: string | undefined): string => {
      const match = /^(\d+):(\d{2}):(\d{2})\.(\d{2})$/.exec(
        value?.trim() ?? "",
      );
      return match
        ? `${match[1]?.padStart(2, "0")}:${match[2]}:${match[3]}.${match[4]}0`
        : "invalid";
    };
    let drawing = false;
    const rawText = parts.slice(fields.length - 1).join(",");
    const text = rawText
      .split(/(\{[^}]*\})/)
      .map((part) => {
        if (part.startsWith("{")) {
          const modes = [...part.matchAll(/\\p(\d+)/g)];
          if (modes.length) drawing = Number(modes.at(-1)?.[1]) > 0;
          return "";
        }
        return drawing ? "" : part;
      })
      .join("")
      .replace(/\\[Nn]/g, "\n")
      .replace(/\\h/g, " ")
      .trim();
    if (!text) continue;
    blocks.push(
      `${assTime(parts[fields.indexOf("start")])} --> ${assTime(parts[fields.indexOf("end")])}\n${text}`,
    );
  }
  return fields ? blocks : null;
}

export function processCaptionText(
  input: string,
  options: { format?: CaptionFormat; transport: "sidecar" | "segment" },
): CaptionProcessingResult {
  if (byteLength(input) > MAX_CAPTION_BYTES) return fail("oversize");
  const normalized = input
    .replace(/^\uFEFF/, "")
    .replace(/\r\n?/g, "\n")
    .replace(/\n+$/, "");
  if (
    normalized.includes("\0") ||
    /^\s*(?:<!doctype|<html|<\?xml|\{|\[\s*["{])/i.test(normalized)
  )
    return fail("invalid-content");
  const warnings = new Set<CaptionWarning>();
  const vtt =
    /^WEBVTT(?:[ \t].*)?\n/.test(normalized) || normalized.trim() === "WEBVTT";
  const ass =
    /^\[Script Info\]/im.test(normalized) || /^\[Events\]/im.test(normalized);
  const format: CaptionFormat = vtt
    ? "vtt"
    : ass
      ? "ass"
      : (options.format ?? "unknown");
  let blocks: string[];
  let header = "WEBVTT";
  if (format === "ass") {
    const converted = assToBlocks(normalized);
    if (!converted) return fail("unsupported-format");
    blocks = converted;
    warnings.add("ass-presentation-loss");
  } else {
    blocks = normalized.split(/\n[ \t]*\n/);
    if (vtt) header = blocks.shift() ?? "WEBVTT";
    else if (
      format !== "srt" &&
      !/^(?:\d+\n)?(?:\d{2,}:)?\d{2}:\d{2}[.,]\d{3} --> /m.test(normalized)
    )
      return fail("unsupported-format");
  }
  let metadataBytes = byteLength(header);
  const retained: string[] = [];
  let inputCueCount = 0;
  let removedCueCount = 0;
  let outputCueCount = 0;
  for (const block of blocks) {
    if (!block.trim()) continue;
    if (vtt && /^(?:NOTE(?:[ \t]|\n|$)|REGION(?:\n|$))/.test(block)) {
      metadataBytes += byteLength(block);
      if (metadataBytes > MAX_METADATA_BYTES) return fail("oversize");
      retained.push(block);
      continue;
    }
    if (vtt && /^STYLE(?:\n|$)/.test(block)) {
      warnings.add("style-removed");
      continue;
    }
    inputCueCount += 1;
    if (inputCueCount > MAX_CUES || byteLength(block) > MAX_CUE_BYTES)
      return fail("oversize");
    const lines = block.split("\n");
    const timingIndex = lines[0]?.includes("-->") ? 0 : 1;
    const timing = /^(\S+)\s+-->\s+(\S+)([^\n]*)$/.exec(
      lines[timingIndex] ?? "",
    );
    const start = timestamp(timing?.[1] ?? "");
    const end = timestamp(timing?.[2] ?? "");
    const text = lines.slice(timingIndex + 1).join("\n");
    if (
      !timing ||
      start === null ||
      end === null ||
      start >= end ||
      !text.trim() ||
      (timingIndex === 1 && lines[0]?.includes("-->"))
    ) {
      warnings.add("invalid-cues-skipped");
      continue;
    }
    if (isPromotion(text)) {
      removedCueCount += 1;
      continue;
    }
    const cleaned = safeMarkup(text);
    if (cleaned !== text) warnings.add("unsafe-markup-removed");
    if (!cleaned.trim()) {
      warnings.add("invalid-cues-skipped");
      continue;
    }
    const id = timingIndex === 1 && vtt ? `${lines[0]}\n` : "";
    retained.push(
      `${id}${timing[1]?.replace(",", ".")} --> ${timing[2]?.replace(",", ".")}${timing[3]}\n${cleaned}`,
    );
    outputCueCount += 1;
  }
  if (metadataBytes > MAX_METADATA_BYTES) return fail("oversize");
  if (!outputCueCount && options.transport === "sidecar")
    return fail("no-usable-cues");
  if (!outputCueCount && warnings.has("invalid-cues-skipped"))
    return fail("invalid-content");
  return {
    ok: true,
    text: `${header}\n\n${retained.join("\n\n")}${retained.length ? "\n" : ""}`,
    format: "vtt",
    inputCueCount,
    outputCueCount,
    removedCueCount,
    warnings: [...warnings],
    version: CAPTION_PROCESSOR_VERSION,
  };
}

export class CaptionReadError extends Error {
  constructor(
    public readonly code: "oversize" | "aborted" | "invalid-content",
  ) {
    super(`Caption read failed: ${code}`);
    this.name = "CaptionReadError";
  }
}

export async function readCaptionResponseText(
  response: Response,
  signal?: AbortSignal,
  maxBytes = MAX_CAPTION_BYTES,
): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const decoder = new TextDecoder("utf-8", { fatal: true });
  let bytes = 0;
  let text = "";
  const cancel = () => {
    void reader.cancel().catch(() => undefined);
  };
  signal?.addEventListener("abort", cancel, { once: true });
  try {
    if (signal?.aborted) throw new CaptionReadError("aborted");
    while (true) {
      const chunk = await reader.read();
      if (signal?.aborted) throw new CaptionReadError("aborted");
      if (chunk.done) break;
      bytes += chunk.value.byteLength;
      if (bytes > maxBytes) throw new CaptionReadError("oversize");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return text + decoder.decode();
  } catch (error) {
    await reader.cancel().catch(() => undefined);
    if (signal?.aborted) throw new CaptionReadError("aborted");
    if (error instanceof CaptionReadError) throw error;
    if (error instanceof TypeError)
      throw new CaptionReadError("invalid-content");
    throw error;
  } finally {
    signal?.removeEventListener("abort", cancel);
    reader.releaseLock();
  }
}
