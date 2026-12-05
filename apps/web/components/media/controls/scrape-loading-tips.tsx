"use client";

import { AnimatePresence, motion } from "framer-motion";
import Link from "next/link";
import { useEffect, useState } from "react";

import {
  SCRAPE_LOADING_TIP_INTERVAL_MS,
  SCRAPE_LOADING_TIPS,
  type ScrapeLoadingTip,
} from "@/lib/scrape/scrape-loading-tips";
import { cn } from "@/lib/utils";

function tipKey(tip: ScrapeLoadingTip): string {
  return typeof tip === "string" ? tip : tip.text;
}

function TipContent({ tip }: { tip: ScrapeLoadingTip }) {
  if (typeof tip === "string") {
    return <span className="block w-full whitespace-pre-line">{tip}</span>;
  }

  return (
    <Link
      href={tip.href}
      target="_blank"
      rel="noopener noreferrer"
      className="block w-full text-[#888] underline decoration-white/30 underline-offset-4 hover:text-white"
    >
      {tip.text}
    </Link>
  );
}

export function ScrapeLoadingTips({ className }: { className?: string }) {
  const [tipIndex, setTipIndex] = useState(0);
  const tip = SCRAPE_LOADING_TIPS[tipIndex] ?? SCRAPE_LOADING_TIPS[0];

  useEffect(() => {
    const timer = window.setInterval(() => {
      setTipIndex((current) => (current + 1) % SCRAPE_LOADING_TIPS.length);
    }, SCRAPE_LOADING_TIP_INTERVAL_MS);

    return () => window.clearInterval(timer);
  }, []);

  if (!tip) {
    return null;
  }

  return (
    <div className={cn("relative h-full w-full", className)}>
      <AnimatePresence mode="wait">
        <motion.p
          key={tipKey(tip)}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.28, ease: "easeInOut" }}
          className="absolute inset-0 flex items-center justify-center text-[13px] leading-5 tracking-[-0.011em] text-[#888]"
        >
          <TipContent tip={tip} />
        </motion.p>
      </AnimatePresence>
    </div>
  );
}
