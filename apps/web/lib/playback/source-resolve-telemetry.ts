export type SourceResolveTelemetryEvent =
  | {
      type: "stale_run_discarded";
      providerId: string;
      runId: number;
    }
  | {
      type: "lookup_aborted_with_success";
      lookupKey: string;
      providerIds: string[];
    }
  | {
      type: "episode_key_masked";
      resolvedEpisodeKey: string;
      currentEpisodeKey: string;
      providerId?: string;
    }
  | {
      type: "winner_committed";
      providerId: string;
      cached: boolean;
      lookupKey: string;
    }
  | {
      type: "batch_waiting_for_earlier";
      candidateProviderId: string;
      pendingProviderIds: string[];
    };

const TELEMETRY_PREFIX = "[source-resolve]";

export function logSourceResolveTelemetry(
  event: SourceResolveTelemetryEvent,
): void {
  if (typeof console === "undefined") {
    return;
  }

  const log =
    process.env.NODE_ENV === "production" ? console.info : console.debug;
  log(TELEMETRY_PREFIX, event);
}
