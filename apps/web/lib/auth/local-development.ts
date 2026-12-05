export function isLoopbackHostname(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]", "::1"].includes(hostname);
}

export function isLocalDevelopmentRequest(
  requestHeaders: Pick<Headers, "get">,
  environment = process.env.NODE_ENV,
): boolean {
  if (environment !== "development") return false;

  const host = requestHeaders.get("host");
  if (!host) return false;
  try {
    const url = new URL(`http://${host}`);
    if (url.host !== host || !isLoopbackHostname(url.hostname)) return false;
    const forwardedHost = requestHeaders.get("x-forwarded-host");
    if (forwardedHost && forwardedHost !== host) return false;
    const origin = requestHeaders.get("origin");
    if (origin && new URL(origin).host !== host) return false;
    return true;
  } catch {
    return false;
  }
}
