import { FeedbackBoard } from "@/app/feedback/feedback-board";
import { listFeatureRequests } from "@/lib/feedback/queries";
import { parseFeatureSort } from "@/lib/feedback/validate";
import type { Metadata } from "next";
import { Geist } from "next/font/google";
import { Suspense } from "react";

const geist = Geist({
  subsets: ["latin"],
  display: "swap",
});

export const metadata: Metadata = {
  title: "Feedback",
  description: "Vote on what tvtvme should build next.",
};

export default function FeedbackPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  return (
    <div
      className={`${geist.className} flex flex-1 flex-col bg-black text-[#ededed] antialiased`}
    >
      <div className="mx-auto flex w-full max-w-[640px] flex-1 flex-col px-5 pb-12 pt-8 sm:px-6 sm:pt-10">
        <div>
          <h1 className="text-[28px] font-semibold leading-none tracking-[-0.045em] sm:text-[32px]">
            What should we build?
          </h1>
          <p className="mt-3 max-w-[46ch] text-[14px] leading-6 text-[#888]">
            Tell us what features we should bring to the platform.
          </p>
        </div>

        <Suspense fallback={<FeedbackSkeleton />}>
          <FeedbackResults searchParams={searchParams} />
        </Suspense>
      </div>
    </div>
  );
}

async function FeedbackResults({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const sort = parseFeatureSort(params.sort);
  const { items, canModerate } = await listFeatureRequests(sort);
  return <FeedbackBoard items={items} sort={sort} canModerate={canModerate} />;
}

function FeedbackSkeleton() {
  return (
    <div className="mt-8" aria-hidden="true">
      <div className="h-[104px] rounded-lg border border-white/10" />
      <div className="mt-10 h-4 w-24 rounded-sm bg-white/5" />
      <div className="mt-4 border-t border-white/10">
        <div className="h-16 border-b border-white/10" />
        <div className="h-16 border-b border-white/10" />
      </div>
    </div>
  );
}
