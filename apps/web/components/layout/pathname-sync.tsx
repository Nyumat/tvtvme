"use client";

import { usePathname } from "next/navigation";
import { useLayoutEffect } from "react";

/** Updates a server-rendered pathname after navigation.
 * Kept behind its own Suspense boundary so the dev pathname promise cannot
 * replace the page with an empty fallback. */
export function PathnameSync({
  onPathname,
}: {
  onPathname: (pathname: string) => void;
}) {
  const pathname = usePathname();

  useLayoutEffect(() => {
    onPathname(pathname);
  }, [onPathname, pathname]);

  return null;
}
