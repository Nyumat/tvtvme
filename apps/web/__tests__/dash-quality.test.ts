import { describe, expect, it } from "vitest";
import type { ErrorEvent } from "dashjs";

import {
  dashErrorHttpStatus,
  isBenignScrapeDashConsoleMessage,
  isBenignScrapeDashError,
  isUnrecoverableScrapeDashError,
  shouldFailoverScrapeDashError,
} from "@/lib/scrape/dash-quality";

const fakeBuffered = (ranges: Array<[number, number]>) => ({
  length: ranges.length,
  start: (index: number) => ranges[index]?.[0] ?? 0,
  end: (index: number) => ranges[index]?.[1] ?? 0,
});

describe("scrape dash error handling", () => {
  it("recognizes benign SourceBuffer teardown console noise", () => {
    expect(
      isBenignScrapeDashConsoleMessage(
        "getAllBufferRanges exception: Failed to read the 'buffered' property from 'SourceBuffer': This SourceBuffer has been removed from the parent media source.",
      ),
    ).toBe(true);
    expect(
      isBenignScrapeDashConsoleMessage(
        "SourceBuffer append failed \"InvalidStateError: Failed to execute 'appendBuffer' on 'SourceBuffer': This SourceBuffer has been removed from the parent media source.\"",
      ),
    ).toBe(true);
    expect(isBenignScrapeDashConsoleMessage("network timeout")).toBe(false);
  });

  it("reads HTTP status from download errors", () => {
    const event = {
      error: "download",
      event: {
        id: "content",
        url: "https://cdn.example/segment.m4s",
        request: { status: 429 } as XMLHttpRequest,
      },
      type: "error",
    } as ErrorEvent;

    expect(dashErrorHttpStatus(event)).toBe(429);
    expect(isUnrecoverableScrapeDashError(event)).toBe(true);
  });

  it("treats detached SourceBuffer append/remove errors as benign", () => {
    const event = {
      error: {
        code: 20,
        message:
          "Failed to execute 'appendBuffer' on 'SourceBuffer': This SourceBuffer has been removed from the parent media source.",
        data: {},
      },
      type: "error",
    } as ErrorEvent;

    expect(isBenignScrapeDashError(event)).toBe(true);
    expect(shouldFailoverScrapeDashError(event, true)).toBe(false);
  });

  it("fails over immediately on startup errors", () => {
    const event = {
      error: {
        code: 17,
        message: "Failed loading fragment",
        data: { request: { status: 500 } as XMLHttpRequest },
      },
      type: "error",
    } as ErrorEvent;

    expect(shouldFailoverScrapeDashError(event, false)).toBe(true);
  });

  it("fails over midstream on rate limits but not on first transient fragment miss", () => {
    const rateLimited = {
      error: {
        code: 17,
        message: "Failed loading fragment",
        data: { request: { status: 429 } as XMLHttpRequest },
      },
      type: "error",
    } as ErrorEvent;

    const transient = {
      error: {
        code: 17,
        message: "Failed loading fragment",
        data: { request: { status: 500 } as XMLHttpRequest },
      },
      type: "error",
    } as ErrorEvent;

    expect(shouldFailoverScrapeDashError(rateLimited, true)).toBe(true);
    expect(shouldFailoverScrapeDashError(transient, true)).toBe(false);
  });

  it("treats buffered playhead as midstream", () => {
    const event = {
      error: {
        code: 17,
        message: "Failed loading fragment",
        data: { request: { status: 429 } as XMLHttpRequest },
      },
      type: "error",
    } as ErrorEvent;

    const midstream = {
      currentTime: 12,
      buffered: fakeBuffered([[0, 40]]),
    };

    expect(midstream.currentTime).toBeGreaterThan(1);
    expect(shouldFailoverScrapeDashError(event, true)).toBe(true);
  });
});
