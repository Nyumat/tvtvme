import { PageContainer } from "@/components/layout/page-container";
import { dynamicCatalogPrefetch as prefetch } from "@/lib/route-segment-config";

export { prefetch };

export default function TVShowPageLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <PageContainer className="bg-transparent">
      <main>{children}</main>
    </PageContainer>
  );
}
