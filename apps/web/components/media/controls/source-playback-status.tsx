"use client";

import { PlaybackErrorView } from "@/components/media/controls/playback-error-view";
import { PlaybackLoadingOverlay } from "@/components/media/controls/playback-loading-overlay";
import {
  statusPanelActions,
  type SourcePlaybackState,
} from "@/lib/playback/derive-source-playback-state";
import type { PlaybackStatusAction } from "@/lib/playback/playback-failure";

type SourcePlaybackStatusProps = {
  state: SourcePlaybackState;
  canNextSource: boolean;
  canClose: boolean;
  onAction: (action: PlaybackStatusAction) => void;
};

export function SourcePlaybackStatus({
  state,
  canNextSource,
  canClose,
  onAction,
}: SourcePlaybackStatusProps) {
  if (state.phase === "success") {
    return null;
  }

  const actions = statusPanelActions(state, { canNextSource, canClose });

  if (state.phase === "error") {
    return (
      <div className="absolute inset-0 z-40 flex items-center justify-center overflow-hidden rounded-[1.35rem] bg-black/80 px-6 backdrop-blur-md">
        <PlaybackErrorView
          failure={state.failure}
          actions={actions}
          onAction={onAction}
          tone="overlay"
        />
      </div>
    );
  }

  const resume = actions.find((action) => action.id === "resume-scraping");
  const iframe = actions.find((action) => action.id === "iframe");

  return (
    <PlaybackLoadingOverlay
      phase={state.phase}
      message={state.phase === "still-there" ? state.message : ""}
      showTips={state.phase === "discovering" || state.phase === "starting"}
      onResume={resume ? () => onAction(resume) : undefined}
      action={
        iframe ? { label: iframe.label, onClick: () => onAction(iframe) } : null
      }
    />
  );
}
