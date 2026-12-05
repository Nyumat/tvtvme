import { Skeleton } from "@/components/ui/skeleton";
import { PageLoadingShell } from "./page-loading-shell";

export function SearchPageLoading() {
  return (
    <PageLoadingShell withPageContainer={false} contentTopSpacing={false}>
      <div
        className="index-container space-y-8 pt-14 md:space-y-10 md:pt-16 lg:space-y-12"
        aria-hidden
      >
        <Skeleton className="h-10 w-40 rounded-lg md:h-16 md:w-56" />
        <div className="space-y-8">
          <Skeleton className="h-14 w-full max-w-2xl rounded-xl" />
          <div className="flex flex-wrap gap-2">
            {Array.from({ length: 4 }).map((_, index) => (
              <Skeleton key={index} className="h-8 w-20 rounded-full" />
            ))}
          </div>
        </div>
      </div>
    </PageLoadingShell>
  );
}
