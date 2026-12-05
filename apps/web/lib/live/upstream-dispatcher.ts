import { resolve4, resolve6 } from "node:dns/promises";
import { isIP } from "node:net";
import { Agent, type Dispatcher } from "undici";

type ResolvedAddress = {
  address: string;
  family: 4 | 6;
};

const TRANSIENT_CODES = new Set([
  "ETIMEDOUT",
  "ECONNRESET",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
]);

let dispatcher: Agent | null = null;

/** A records first. AAAA records are only used when the name has no IPv4 address. */
export const orderLiveUpstreamAddresses = (
  ipv4: readonly string[],
  ipv6: readonly string[],
  family?: number,
): ResolvedAddress[] => {
  const v4 = ipv4.map((address) => ({ address, family: 4 as const }));
  const v6 = ipv6.map((address) => ({ address, family: 6 as const }));

  if (family === 4) {
    return v4;
  }

  if (family === 6) {
    return v6;
  }

  if (v4.length > 0) {
    return v4;
  }

  return v6;
};

const lookupFamily = (options: unknown) =>
  typeof options === "object" && options && "family" in options
    ? Number((options as { family?: number }).family)
    : typeof options === "number"
      ? options
      : undefined;

const lookupAll = (options: unknown) =>
  typeof options === "object" &&
  options !== null &&
  "all" in options &&
  Boolean((options as { all?: boolean }).all);

export const lookupLiveUpstream = (
  hostname: string,
  options: unknown,
  callback: (
    error: NodeJS.ErrnoException | null,
    address: string | ResolvedAddress[],
    family?: number,
  ) => void,
) => {
  const family = isIP(hostname);

  if (family !== 0) {
    const address = { address: hostname, family: family as 4 | 6 };
    if (lookupAll(options)) {
      callback(null, [address]);
      return;
    }
    callback(null, address.address, address.family);
    return;
  }

  void Promise.all([
    resolve4(hostname).catch(() => [] as string[]),
    resolve6(hostname).catch(() => [] as string[]),
  ]).then(
    ([ipv4, ipv6]) => {
      const addresses = orderLiveUpstreamAddresses(
        ipv4,
        ipv6,
        lookupFamily(options),
      );
      const first = addresses[0];

      if (!first) {
        const error = Object.assign(new Error(`ENOTFOUND ${hostname}`), {
          code: "ENOTFOUND",
          hostname,
        });
        callback(error, "");
        return;
      }

      if (lookupAll(options)) {
        callback(null, addresses);
        return;
      }

      callback(null, first.address, first.family);
    },
    (error: unknown) => {
      const cause = error instanceof Error ? error : new Error(String(error));
      const code =
        "code" in cause && typeof cause.code === "string"
          ? cause.code
          : "ENOTFOUND";
      callback(Object.assign(cause, { code }), "");
    },
  );
};

/** c-ares lookup, so live bursts do not fill Node's dns.lookup thread pool. */
export const getLiveUpstreamDispatcher = (): Agent => {
  if (!dispatcher) {
    dispatcher = new Agent({
      connections: 6,
      connectTimeout: 10_000,
      headersTimeout: 15_000,
      bodyTimeout: 0,
      connect: {
        lookup: lookupLiveUpstream,
        autoSelectFamily: true,
        autoSelectFamilyAttemptTimeout: 2_500,
      },
    });
  }

  return dispatcher;
};

export const liveUpstreamDispatcherInit = (): { dispatcher: Dispatcher } => ({
  dispatcher: getLiveUpstreamDispatcher(),
});

const errorCode = (error: unknown) => {
  if (!error || typeof error !== "object" || !("code" in error)) {
    return null;
  }

  const code = (error as { code?: unknown }).code;
  return typeof code === "string" ? code : null;
};

export const isTransientLiveNetworkError = (error: unknown): boolean => {
  const code = errorCode(error);

  if (code && TRANSIENT_CODES.has(code)) {
    return true;
  }

  if (error instanceof AggregateError) {
    return error.errors.some((entry) => isTransientLiveNetworkError(entry));
  }

  if (error && typeof error === "object" && "cause" in error) {
    return isTransientLiveNetworkError((error as { cause?: unknown }).cause);
  }

  return false;
};
