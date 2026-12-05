"use client";

import { Component, type ErrorInfo, type ReactNode } from "react";

import { PlaybackErrorView } from "@/components/media/controls/playback-error-view";
import {
  errorRecoveryActions,
  playbackFailureFromMessage,
  type PlaybackStatusAction,
} from "@/lib/playback/playback-failure";

type PlaybackErrorBoundaryProps = {
  children: ReactNode;
  onClose?: () => void;
  onRetry?: () => void;
};

type PlaybackErrorBoundaryState = {
  hasError: boolean;
  message: string;
};

export class PlaybackErrorBoundary extends Component<
  PlaybackErrorBoundaryProps,
  PlaybackErrorBoundaryState
> {
  state: PlaybackErrorBoundaryState = {
    hasError: false,
    message: "",
  };

  static getDerivedStateFromError(error: Error): PlaybackErrorBoundaryState {
    return {
      hasError: true,
      message: error.message || "Playback failed unexpectedly",
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("[PlaybackErrorBoundary]", error, info.componentStack);
  }

  private handleRetry = (): void => {
    this.setState({ hasError: false, message: "" });
    this.props.onRetry?.();
  };

  private handleAction = (action: PlaybackStatusAction): void => {
    switch (action.id) {
      case "retry":
        this.handleRetry();
        return;
      case "close":
        this.props.onClose?.();
        return;
      case "next-source":
      case "iframe":
      case "change-source":
      case "resume-scraping":
        return;
      default: {
        const exhaustive: never = action.id;
        return exhaustive;
      }
    }
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    const failure = playbackFailureFromMessage(this.state.message);
    const actions = errorRecoveryActions({
      failure,
      canNextSource: false,
      canClose: Boolean(this.props.onClose),
    });

    return (
      <PlaybackErrorView
        failure={failure}
        actions={actions}
        onAction={this.handleAction}
        tone="fullscreen"
      />
    );
  }
}
