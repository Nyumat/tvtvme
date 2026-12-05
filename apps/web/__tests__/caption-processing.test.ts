import { describe, expect, it } from "vitest";
import {
  MAX_CAPTION_BYTES,
  processCaptionText,
  readCaptionResponseText,
} from "@/lib/scrape/caption-processing";
const options = { transport: "sidecar" as const };
const cue = (text: string, time = "00:00:05.000 --> 00:00:15.000") =>
  `${time}\n${text}`;
const vtt = (...cues: string[]) => `WEBVTT\n\n${cues.join("\n\n")}\n`;
describe("caption processing", () => {
  it("removes whole promotions anywhere while preserving URL dialogue", () => {
    const result = processCaptionText(
      vtt(
        cue(
          "Visit hoofoot.ru to watch all sports livestream and highlights for free",
        ),
        cue(
          "Visit sportdb.pro to watch all sports livestream and highlights for free",
          "00:56:12.600 --> 00:56:15.850",
        ),
        cue("Visit example.org for free advice."),
      ),
      options,
    );
    expect(result).toMatchObject({
      ok: true,
      inputCueCount: 3,
      outputCueCount: 1,
      removedCueCount: 2,
    });
    if (result.ok)
      expect(result.text).toContain("Visit example.org for free advice.");
  });
  it("handles formatting/entities and preserves mixed dialogue", () => {
    expect(
      processCaptionText(
        vtt(
          cue(
            "<i>Visit new-domain.tv</i> to watch all sports\n livestream and highlights for free",
          ),
          cue(
            "Visit hoofoot.ru to watch all sports livestream and highlights for free\nHello.",
          ),
        ),
        options,
      ),
    ).toMatchObject({ ok: true, outputCueCount: 1, removedCueCount: 1 });
  });
  it("preserves metadata, IDs, settings, overlaps and remains idempotent", () => {
    const input =
      "WEBVTT\nX-TIMESTAMP-MAP=LOCAL:00:00:00.000,MPEGTS:900000\n\nREGION\nid:dialogue\nwidth:80%\n\nNOTE provenance\nhello\n\nfirst\n00:01.000 --> 00:03.000 line:90% region:dialogue\n<v Alice><i>Hello</i></v>\n\nsecond\n00:02.000 --> 00:04.000\n[music]\n";
    const result = processCaptionText(input, options);
    expect(result).toMatchObject({
      ok: true,
      text: input,
      outputCueCount: 2,
      warnings: [],
    });
    if (result.ok)
      expect(processCaptionText(result.text, options)).toMatchObject({
        ok: true,
        text: input,
      });
  });
  it("normalizes SRT BOM, CR line endings and commas", () => {
    expect(
      processCaptionText("\ufeff1\r00:00:01,000 --> 00:00:02,000\rHello\r", {
        ...options,
        format: "srt",
      }),
    ).toMatchObject({
      ok: true,
      text: vtt(cue("Hello", "00:00:01.000 --> 00:00:02.000")),
    });
  });
  it("detects VTT over wrong hint", () => {
    expect(
      processCaptionText(vtt(cue("Hello")), { ...options, format: "ass" }),
    ).toMatchObject({ ok: true });
  });
  it("converts ASS custom field order, commas, multiline with loss warning", () => {
    expect(
      processCaptionText(
        "[Script Info]\n[Events]\nFormat: End, Start, Layer, Text\nDialogue: 0:00:02.00,0:00:01.00,0,{\\i1}Hello, friend\\N[music]",
        options,
      ),
    ).toMatchObject({
      ok: true,
      text: vtt(cue("Hello, friend\n[music]", "00:00:01.000 --> 00:00:02.000")),
      warnings: ["ass-presentation-loss"],
    });
  });
  it("omits ASS drawing paths and rejects unsupported layout", () => {
    expect(
      processCaptionText(
        "[Events]\nFormat: Start, End, Text\nDialogue: 0:00:01.00,0:00:02.00,{\\p1}m 0 0 l 10 10{\\p0}Hello",
        options,
      ),
    ).toMatchObject({
      ok: true,
      text: vtt(cue("Hello", "00:00:01.000 --> 00:00:02.000")),
    });
    expect(
      processCaptionText(
        "[Events]\nFormat: Text, Start, End\nDialogue: hi,0:00:01.00,0:00:02.00",
        options,
      ),
    ).toMatchObject({ ok: false, error: "unsupported-format" });
  });
  it("rejects empty sidecar and allows empty/all-ad segments", () => {
    const ad = vtt(
      cue(
        "Visit sportdb.pro to watch all sports livestream and highlights for free",
      ),
    );
    expect(processCaptionText(ad, options)).toEqual({
      ok: false,
      error: "no-usable-cues",
    });
    expect(processCaptionText(ad, { transport: "segment" })).toMatchObject({
      ok: true,
      outputCueCount: 0,
      removedCueCount: 1,
    });
    expect(
      processCaptionText("WEBVTT\n\n", { transport: "segment" }),
    ).toMatchObject({ ok: true, outputCueCount: 0 });
  });
  it("skips malformed cues with warnings; fails malformed segments", () => {
    const bad = cue("wrong", "00:00:70.000 --> 00:00:71.000");
    expect(processCaptionText(vtt(bad, cue("fine")), options)).toMatchObject({
      ok: true,
      outputCueCount: 1,
      warnings: ["invalid-cues-skipped"],
    });
    expect(
      processCaptionText(vtt(bad), { transport: "segment" }),
    ).toMatchObject({ ok: false, error: "invalid-content" });
  });
  it("rejects HTML, JSON, NUL, oversized files", () => {
    for (const input of [
      "<!doctype html><html>error</html>",
      '{"error":"bad"}',
      "WEBVTT\n\n\0",
    ])
      expect(processCaptionText(input, options)).toMatchObject({
        ok: false,
        error: "invalid-content",
      });
    expect(
      processCaptionText("x".repeat(MAX_CAPTION_BYTES + 1), options),
    ).toEqual({ ok: false, error: "oversize" });
  });
  it("removes unsafe markup/styles", () => {
    expect(
      processCaptionText(
        vtt(
          "STYLE\n::cue { background: url(https://example.org) }",
          cue('<img src=x onerror="alert(1)"><b>Hello</b>'),
        ),
        options,
      ),
    ).toMatchObject({
      ok: true,
      text: vtt(cue("<b>Hello</b>")),
      warnings: ["style-removed", "unsafe-markup-removed"],
    });
  });
});
describe("bounded reads", () => {
  it("decodes split UTF-8", async () => {
    const data = new TextEncoder().encode("héllo");
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(data.slice(0, 2));
        c.enqueue(data.slice(2));
        c.close();
      },
    });
    expect(await readCaptionResponseText(new Response(stream))).toBe("héllo");
  });
  it("rejects invalid UTF-8", async () => {
    await expect(
      readCaptionResponseText(new Response(new Uint8Array([0xff]))),
    ).rejects.toMatchObject({ code: "invalid-content" });
  });
  it("cancels oversized stream", async () => {
    let cancelled = false;
    const stream = new ReadableStream<Uint8Array>({
      start(c) {
        c.enqueue(new Uint8Array(MAX_CAPTION_BYTES + 1));
      },
      cancel() {
        cancelled = true;
      },
    });
    await expect(
      readCaptionResponseText(new Response(stream)),
    ).rejects.toMatchObject({ code: "oversize" });
    expect(cancelled).toBe(true);
  });
  it("cancels pending reads on abort", async () => {
    const controller = new AbortController();
    const reading = readCaptionResponseText(
      new Response(new ReadableStream<Uint8Array>({})),
      controller.signal,
    );
    controller.abort();
    await expect(reading).rejects.toMatchObject({ code: "aborted" });
  });
});
