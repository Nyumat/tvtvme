import { PersonScrollReset } from "@/components/person/person-scroll-reset";
import { dynamicCatalogPrefetch as prefetch } from "@/lib/route-segment-config";
import { Suspense } from "react";

export { prefetch };

export default function PersonLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <div className="min-h-screen bg-background">
      <Suspense fallback={null}>
        <PersonScrollReset />
      </Suspense>
      {children}
    </div>
  );
}
