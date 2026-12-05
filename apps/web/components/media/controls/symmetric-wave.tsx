"use client";

import { cn } from "@/lib/utils";

import "./symmetric-wave.css";

const WAVE_STEPS = [1, 2, 3, 4, 5, 5, 4, 3, 2, 1] as const;

type SymmetricWaveProps = {
  className?: string;
  /** Filled cell. Defaults to the loading-ui block. */
  block?: string;
  /** Dim track behind each cell. */
  track?: string;
  active?: boolean;
};

/**
 * ASCII symmetric wave from loading-ui (MIT).
 * https://21st.dev/@loading-ui/components/symmetric-wave
 */
export function SymmetricWave({
  className,
  block = "█",
  track = "░",
  active = true,
}: SymmetricWaveProps) {
  return (
    <span
      aria-hidden
      className={cn(
        "relative inline-flex h-[1em] w-[10ch] overflow-hidden font-mono text-[22px] leading-none text-current select-none",
        className,
      )}
    >
      {WAVE_STEPS.map((step, index) => (
        <span
          key={index}
          className="relative flex h-full w-[1ch] items-center justify-center"
        >
          <span className="opacity-30">{track}</span>
          <span
            className="symmetric-wave-block absolute inset-0 flex items-center justify-center"
            style={
              active
                ? {
                    animation: `loading-ui-symmetric-wave-${step} var(--duration, 2s) linear infinite`,
                  }
                : { opacity: 0.45 }
            }
          >
            {block}
          </span>
        </span>
      ))}
    </span>
  );
}
