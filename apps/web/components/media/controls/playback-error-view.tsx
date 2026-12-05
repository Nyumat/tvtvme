"use client";

import { Button } from "@/components/ui/button";
import {
  playbackFailureTitle,
  type PlaybackFailure,
  type PlaybackStatusAction,
} from "@/lib/playback/playback-failure";
import { cn } from "@/lib/utils";

type PlaybackErrorTone = "inline" | "overlay" | "fullscreen";

type PlaybackErrorViewProps = {
  failure: PlaybackFailure;
  actions: PlaybackStatusAction[];
  onAction: (action: PlaybackStatusAction) => void;
  tone: PlaybackErrorTone;
  className?: string;
};

const toneClassName: Record<PlaybackErrorTone, string> = {
  inline:
    "flex h-full w-full items-center justify-center bg-black px-4 text-center sm:px-6",
  overlay: "w-full text-center",
  fullscreen:
    "absolute inset-0 z-50 flex items-center justify-center bg-black/95 px-4 text-center sm:px-6",
};

export function PlaybackErrorView({
  failure,
  actions,
  onAction,
  tone,
  className,
}: PlaybackErrorViewProps) {
  const primary = actions.find((action) => action.emphasis === "primary");
  const secondary = actions.find((action) => action.emphasis === "secondary");
  const link = actions.find((action) => action.emphasis === "link");

  return (
    <div className={cn(toneClassName[tone], className)} role="alert">
      <div className="mx-auto flex w-full max-w-md flex-col items-center gap-4">
        <p className="text-lg font-medium text-white">
          {playbackFailureTitle(failure)}
        </p>
        {primary || secondary || link ? (
          <div className="flex flex-col items-center gap-3">
            {primary || secondary ? (
              <div className="flex flex-wrap items-center justify-center gap-3">
                {primary ? (
                  <Button type="button" onClick={() => onAction(primary)}>
                    {primary.label}
                  </Button>
                ) : null}
                {secondary ? (
                  <Button
                    type="button"
                    variant="secondary"
                    onClick={() => onAction(secondary)}
                  >
                    {secondary.label}
                  </Button>
                ) : null}
              </div>
            ) : null}
            {link ? (
              <button
                type="button"
                onClick={() => onAction(link)}
                className="text-sm text-white/60 underline-offset-2 hover:text-white hover:underline"
              >
                {link.label}
              </button>
            ) : null}
          </div>
        ) : null}
      </div>
    </div>
  );
}
