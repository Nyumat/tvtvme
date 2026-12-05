"use client";

import { MediaDetailScrollReset } from "@/components/media/media-detail-scroll-reset";
import { usePathname } from "next/navigation";
import { Suspense } from "react";

const PersonScrollResetInner = () => {
  const pathname = usePathname();
  return <MediaDetailScrollReset restoreKey={pathname} />;
};

export const PersonScrollReset = () => (
  <Suspense fallback={null}>
    <PersonScrollResetInner />
  </Suspense>
);
