"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { usePlayerEngine } from "@/hooks/use-movi-preview";

import {
  classifyStreamFailure,
  type EngineErrorKind,
  type PlaybackFailureReason,
} from "@/lib/direct/playbackFailure";
import {
  engineSourceUrl,
  nextFallbackEngine,
  playbackEngineLabel,
  selectInitialEngine,
  shouldRetainMoviEngine,
  type DirectEngineSelectionOptions,
  type DirectPlaybackEngine,
} from "@tvtvme/playback";
import { prefetchMoviMediaBytes } from "@/lib/player/prefetch-player-media";
import { streamIdentity } from "@/lib/direct/streamUtils";
import type { DirectStream } from "@tvtvme/playback";

type UseDirectPlaybackOrchestratorOptions = {
  stream: DirectStream;
  candidates?: DirectStream[];
  onReady?: (stream: DirectStream) => void;
  onExhausted?: () => void;
};

export function useDirectPlaybackOrchestrator({
  stream,
  candidates,
  onReady,
  onExhausted,
}: UseDirectPlaybackOrchestratorOptions) {
  const { engine: userPlayerEngine } = usePlayerEngine();
  const engineSelection = useMemo<DirectEngineSelectionOptions>(
    () => ({ userPlayerEngine }),
    [userPlayerEngine],
  );

  const onExhaustedRef = useRef(onExhausted);
  onExhaustedRef.current = onExhausted;
  const candidateList = candidates?.length ? candidates : [stream];
  const candidateListRef = useRef(candidateList);
  candidateListRef.current = candidateList;

  const [activeStream, setActiveStream] = useState(stream);
  const [engine, setEngine] = useState<DirectPlaybackEngine | null>(() =>
    selectInitialEngine(stream, engineSelection),
  );
  const [failed, setFailed] = useState(
    () => selectInitialEngine(stream, engineSelection) === null,
  );
  const [failureReason, setFailureReason] =
    useState<PlaybackFailureReason | null>(() =>
      selectInitialEngine(stream, engineSelection) === null
        ? "no_engine"
        : null,
    );
  const [buffering, setBuffering] = useState(true);
  const [statusNote, setStatusNote] = useState<string | null>(null);
  const [playbackAttempt, setPlaybackAttempt] = useState(0);
  const [engineLabel, setEngineLabel] = useState<string>(() => {
    const initial = selectInitialEngine(stream, engineSelection);
    return initial
      ? playbackEngineLabel(initial, engineSourceUrl(stream, initial))
      : "Unavailable";
  });

  const triedEnginesRef = useRef<Set<DirectPlaybackEngine>>(new Set());
  const triedStreamsRef = useRef<Set<string>>(
    new Set([streamIdentity(stream)]),
  );
  const advancingRef = useRef(false);
  const readyReportedRef = useRef(false);
  const lastErrorKindRef = useRef<EngineErrorKind>("error");
  const activeStreamRef = useRef(activeStream);
  activeStreamRef.current = activeStream;

  const exhaustActiveStream = useCallback(
    (lastEngine: DirectPlaybackEngine | null) => {
      if (advancingRef.current) return;
      advancingRef.current = true;
      setBuffering(true);

      const current = activeStreamRef.current;
      triedStreamsRef.current.add(streamIdentity(current));
      const next = candidateListRef.current.find(
        (candidate) => !triedStreamsRef.current.has(streamIdentity(candidate)),
      );
      if (next) {
        setFailed(false);
        setFailureReason(null);
        setStatusNote(null);
        advancingRef.current = false;
        setActiveStream(next);
        return;
      }

      void (async () => {
        const reason = await classifyStreamFailure(
          current,
          lastEngine,
          lastErrorKindRef.current,
        );
        setFailureReason(reason);
        setFailed(true);
        setBuffering(false);
        setStatusNote(null);
        advancingRef.current = false;
        onExhaustedRef.current?.();
      })();
    },
    [],
  );

  const incomingKey = streamIdentity(stream);
  const incomingStreamRef = useRef(stream);
  incomingStreamRef.current = stream;

  useEffect(() => {
    const incoming = incomingStreamRef.current;
    setActiveStream(incoming);
    triedStreamsRef.current = new Set([streamIdentity(incoming)]);
    advancingRef.current = false;
    setStatusNote(null);
    setFailureReason(
      selectInitialEngine(incoming, engineSelection) === null
        ? "no_engine"
        : null,
    );
  }, [engineSelection, incomingKey]);

  useEffect(() => {
    triedEnginesRef.current = new Set();
    const initial = selectInitialEngine(activeStream, engineSelection);
    setEngine(initial);
    setFailed(initial === null);
    setBuffering(true);
    setEngineLabel(
      initial
        ? playbackEngineLabel(initial, engineSourceUrl(activeStream, initial))
        : "Unavailable",
    );
    readyReportedRef.current = false;
    lastErrorKindRef.current = "error";
    setPlaybackAttempt(0);
    if (initial === null) {
      void exhaustActiveStream(null);
    }
  }, [activeStream, engineSelection, exhaustActiveStream]);

  useEffect(() => {
    if (engine !== "movi") return;
    return prefetchMoviMediaBytes(engineSourceUrl(activeStream, "movi"));
  }, [activeStream, engine]);

  const handleEngineReady = useCallback(() => {
    setBuffering(false);
    setStatusNote(null);
    if (readyReportedRef.current) return;
    readyReportedRef.current = true;
    onReady?.(activeStream);
  }, [activeStream, onReady]);

  const handleEngineError = useCallback(
    (detail?: { kind?: EngineErrorKind }) => {
      if (detail?.kind) {
        lastErrorKindRef.current = detail.kind;
      }
      if (!engine) {
        void exhaustActiveStream(null);
        return;
      }
      triedEnginesRef.current.add(engine);
      const fallback = nextFallbackEngine(
        activeStream,
        engine,
        triedEnginesRef.current,
        engineSelection,
      );
      if (fallback) {
        const label = playbackEngineLabel(
          fallback,
          engineSourceUrl(activeStream, fallback),
        );
        setStatusNote(`Trying ${label}…`);
        setEngine(fallback);
        setEngineLabel(label);
        setBuffering(true);
        return;
      }
      void exhaustActiveStream(engine);
    },
    [activeStream, engine, engineSelection, exhaustActiveStream],
  );

  return {
    activeStream,
    engine,
    failed,
    failureReason,
    buffering,
    statusNote,
    engineLabel,
    playbackAttempt,
    triedStreamsCount: triedStreamsRef.current.size,
    handleEngineReady,
    handleEngineError,
  };
}
