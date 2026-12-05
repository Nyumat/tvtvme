import "server-only";

import { match } from "ts-pattern";

import { fetchEffect, HttpFailure, runEffect } from "@/lib/effect";

type CalluspiratesResponseKind = "json" | "binary" | "event-stream";

type CalluspiratesFetchInit = RequestInit & {
  timeoutMs?: number;
  responseKind?: CalluspiratesResponseKind;
};

function defaultAcceptHeader(kind: CalluspiratesResponseKind): string {
  return match(kind)
    .with("binary", () => "*/*")
    .with("event-stream", () => "text/event-stream")
    .with("json", () => "application/json")
    .exhaustive();
}

export async function fetchCalluspirates(
  input: string,
  init: CalluspiratesFetchInit = {},
): Promise<Response> {
  const secret = process.env.CALLUSPIRATES_INTERNAL_SECRET?.trim();
  if (!secret) {
    throw new Error("CALLUSPIRATES_INTERNAL_SECRET is not configured");
  }

  const responseKind = init.responseKind ?? "json";
  const headers = new Headers(init.headers);
  headers.set("Authorization", `Bearer ${secret}`);
  if (!headers.has("Accept")) {
    headers.set("Accept", defaultAcceptHeader(responseKind));
  }

  const timeoutMs = init.timeoutMs ?? 120_000;
  const { timeoutMs: _timeout, responseKind: _kind, ...rest } = init;
  const timeoutSignal = AbortSignal.timeout(timeoutMs);
  const signal = rest.signal
    ? AbortSignal.any([rest.signal, timeoutSignal])
    : timeoutSignal;

  try {
    return await runEffect(
      fetchEffect({
        service: "calluspirates",
        input,
        init: {
          ...rest,
          cache: rest.cache ?? "no-store",
          headers,
          signal,
        },
      }),
    );
  } catch (error) {
    if (error instanceof HttpFailure && error.cause !== undefined) {
      throw error.cause;
    }
    throw error;
  }
}
