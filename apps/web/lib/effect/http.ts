import { Data, Effect } from "effect";

export type HttpFailureKind = "transport" | "timeout" | "http" | "decode";

export class HttpFailure extends Data.TaggedError("HttpFailure")<{
  readonly service: string;
  readonly kind: HttpFailureKind;
  readonly message: string;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly cause?: unknown;
}> {}

export type EffectFetchInit = RequestInit & {
  next?: {
    revalidate?: number | false;
    tags?: string[];
  };
  dispatcher?: unknown;
};

export type EffectFetch = (
  input: RequestInfo | URL,
  init: EffectFetchInit,
) => Promise<Response>;

export type FetchEffectOptions = {
  service: string;
  input: RequestInfo | URL;
  init?: EffectFetchInit;
  timeoutMs?: number;
  /** Undici or another client. Defaults to global `fetch`. */
  fetchImpl?: EffectFetch;
};

const failure = (
  service: string,
  kind: HttpFailureKind,
  message: string,
  extra?: {
    status?: number;
    retryAfterMs?: number;
    cause?: unknown;
  },
) =>
  new HttpFailure({
    service,
    kind,
    message,
    ...extra,
  });

const combineAbortSignals = (
  left: AbortSignal,
  right: AbortSignal,
): AbortSignal => {
  if (typeof AbortSignal.any === "function") {
    return AbortSignal.any([left, right]);
  }

  const controller = new AbortController();
  const abortFrom = (signal: AbortSignal) => {
    if (controller.signal.aborted) return;
    controller.abort(signal.reason);
  };
  for (const signal of [left, right]) {
    if (signal.aborted) {
      abortFrom(signal);
      break;
    }
    signal.addEventListener("abort", () => abortFrom(signal), { once: true });
  }
  return controller.signal;
};

const retryAfterMs = (response: Response): number | undefined => {
  const header = response.headers.get("retry-after");
  if (!header) return undefined;
  const seconds = Number(header);
  if (!Number.isFinite(seconds) || seconds <= 0) return undefined;
  return seconds * 1000;
};

export const fetchEffect = ({
  service,
  input,
  init,
  timeoutMs,
  fetchImpl,
}: FetchEffectOptions): Effect.Effect<Response, HttpFailure> => {
  const request = Effect.tryPromise({
    try: (signal) => {
      const { signal: callerSignal, ...rest } = init ?? {};
      const combined =
        callerSignal && callerSignal !== signal
          ? combineAbortSignals(callerSignal, signal)
          : signal;
      const requestInit = { ...rest, signal: combined };
      return (fetchImpl ?? fetch)(input, requestInit);
    },
    catch: (cause) =>
      failure(service, "transport", `${service} request failed`, { cause }),
  });

  if (timeoutMs === undefined) return request;

  return request.pipe(
    Effect.timeoutFail({
      duration: `${timeoutMs} millis`,
      onTimeout: () =>
        failure(service, "timeout", `${service} request timed out`),
    }),
  );
};

export const requireOk = (
  service: string,
  response: Response,
): Effect.Effect<Response, HttpFailure> =>
  response.ok
    ? Effect.succeed(response)
    : Effect.fail(
        failure(
          service,
          "http",
          `${service} request failed with status ${response.status}`,
          {
            status: response.status,
            retryAfterMs: retryAfterMs(response),
          },
        ),
      );

export const readJson = <T>(
  service: string,
  response: Response,
): Effect.Effect<T, HttpFailure> =>
  Effect.tryPromise({
    try: () => response.json() as Promise<T>,
    catch: (cause) =>
      failure(service, "decode", `${service} returned invalid JSON`, {
        cause,
      }),
  });

export const readArrayBuffer = (
  service: string,
  response: Response,
): Effect.Effect<ArrayBuffer, HttpFailure> =>
  Effect.tryPromise({
    try: () => response.arrayBuffer(),
    catch: (cause) =>
      failure(service, "decode", `${service} returned an unreadable body`, {
        cause,
      }),
  });

export const fetchJsonEffect = <T>(
  options: FetchEffectOptions,
): Effect.Effect<T, HttpFailure> =>
  Effect.gen(function* () {
    const response = yield* fetchEffect(options);
    const ok = yield* requireOk(options.service, response);
    return yield* readJson<T>(options.service, ok);
  });
