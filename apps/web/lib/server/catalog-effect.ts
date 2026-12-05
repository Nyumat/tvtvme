import "server-only";

import {
  fetchEffect,
  readJson,
  requireOk,
  type HttpFailure,
} from "@/lib/effect/http";
import { runEffect } from "@/lib/effect/run";
import { Data, Effect } from "effect";

export type CatalogProvider = "anilist" | "kitsu" | "tmdb" | "jikan";

export type CatalogProviderErrorKind =
  | "transport"
  | "timeout"
  | "http"
  | "decode"
  | "graphql";

export class CatalogProviderError extends Data.TaggedError(
  "CatalogProviderError",
)<{
  readonly provider: CatalogProvider;
  readonly kind: CatalogProviderErrorKind;
  readonly message: string;
  readonly status?: number;
  readonly retryAfterMs?: number;
  readonly cause?: unknown;
}> {}

type NextFetchRequestInit = RequestInit & {
  next?: {
    revalidate?: number | false;
    tags?: string[];
  };
};

type FetchResponseOptions = {
  provider: CatalogProvider;
  input: RequestInfo | URL;
  init?: NextFetchRequestInit;
  timeoutMs: number;
};

const toCatalogError = (
  provider: CatalogProvider,
  failure: HttpFailure,
): CatalogProviderError =>
  new CatalogProviderError({
    provider,
    kind: failure.kind,
    message: failure.message,
    status: failure.status,
    retryAfterMs: failure.retryAfterMs,
    cause: failure.cause,
  });

const asCatalog =
  (provider: CatalogProvider) =>
  <A>(
    effect: Effect.Effect<A, HttpFailure>,
  ): Effect.Effect<A, CatalogProviderError> =>
    effect.pipe(
      Effect.mapError((failure) => toCatalogError(provider, failure)),
    );

export const fetchResponseEffect = ({
  provider,
  input,
  init,
  timeoutMs,
}: FetchResponseOptions): Effect.Effect<Response, CatalogProviderError> =>
  asCatalog(provider)(
    fetchEffect({
      service: provider,
      input,
      init,
      timeoutMs,
    }),
  );

export const requireOkResponse = (
  provider: CatalogProvider,
  response: Response,
): Effect.Effect<Response, CatalogProviderError> =>
  asCatalog(provider)(requireOk(provider, response));

export const readJsonEffect = <T>(
  provider: CatalogProvider,
  response: Response,
): Effect.Effect<T, CatalogProviderError> =>
  asCatalog(provider)(readJson<T>(provider, response));

export const runCatalogEffect = runEffect;
