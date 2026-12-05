import { IndexPage } from "@/components/catalog/index-page";
import { SearchPageClient } from "@/components/search/search";

export function SearchPageShell() {
  return (
    <IndexPage
      contentTopSpacing={false}
      sectionClassName="pt-0 md:pt-0"
      className="space-y-0"
      pathname="/search"
    >
      <div className="w-full" data-search-ssr="1">
        <SearchPageClient />
      </div>
    </IndexPage>
  );
}
