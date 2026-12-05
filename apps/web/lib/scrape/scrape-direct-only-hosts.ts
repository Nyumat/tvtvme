/** Embed/catalog shells that break or hang behind gluetun — keep on direct egress. */
export const isScrapeDirectOnlyShellHostname = (hostname: string): boolean => {
  const host = hostname.toLowerCase();
  return (
    host === "ww1.goojara.to" ||
    host === "lookmovie2.to" ||
    host === "lookmovie2.la" ||
    host === "pressplayx.to"
  );
};
