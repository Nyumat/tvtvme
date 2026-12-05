"use client";

import { useState } from "react";
import { motion } from "framer-motion";

import { ImdbStreamVideo } from "@/components/hero/imdb-stream-video";
import {
  HERO_AMBIENT_VIDEO_MASK,
  HERO_MEDIA_TRANSITION,
} from "@/components/hero/hero-overlay";

type AmbientImdbBackdropProps = {
  mp4Url: string | null;
  hlsUrl: string | null;
  isMuted: boolean;
  onAutoplayBlocked(): void;
  onError(): void;
};

/** IMDb trailer behind the detail hero. The still stays up until it plays. */
export function AmbientImdbBackdrop({
  mp4Url,
  hlsUrl,
  isMuted,
  onAutoplayBlocked,
  onError,
}: AmbientImdbBackdropProps) {
  const [isReady, setIsReady] = useState(false);

  return (
    <motion.div
      className="pointer-events-none absolute inset-0 z-[1] overflow-hidden"
      initial={false}
      animate={{ opacity: isReady ? 1 : 0 }}
      transition={HERO_MEDIA_TRANSITION}
      style={{
        maskImage: HERO_AMBIENT_VIDEO_MASK,
        WebkitMaskImage: HERO_AMBIENT_VIDEO_MASK,
      }}
    >
      <ImdbStreamVideo
        mp4Url={mp4Url}
        hlsUrl={hlsUrl}
        playback="ambient"
        isMuted={isMuted}
        onAutoplayBlocked={onAutoplayBlocked}
        onCanPlay={() => setIsReady(true)}
        onError={() => {
          setIsReady(false);
          onError();
        }}
        className="absolute left-1/2 top-1/2 aspect-video h-[calc(100%+14rem)] min-w-[calc(100%+14rem)] -translate-x-1/2 -translate-y-[calc(50%+25px)] scale-[1.015] object-cover"
      />
    </motion.div>
  );
}
