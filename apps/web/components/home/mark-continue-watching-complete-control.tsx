"use client";

import { Button } from "@/components/ui/button";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { cn } from "@/lib/utils";
import { Check } from "lucide-react";
import { useEffect, useRef, useState } from "react";

export type MarkContinueWatchingCompleteControlProps = {
  title: string;
  isPending?: boolean;
  onConfirm: () => void | Promise<void>;
  onRemove?: () => void | Promise<void>;
  className?: string;
};

const POPOVER_CLOSE_FALLBACK_MS = 400;

export function MarkContinueWatchingCompleteControl({
  title,
  isPending = false,
  onConfirm,
  onRemove,
  className,
}: MarkContinueWatchingCompleteControlProps) {
  const [open, setOpen] = useState(false);
  const [showRemove, setShowRemove] = useState(false);
  const [closingToConfirm, setClosingToConfirm] = useState(false);
  const actionsRef = useRef({ onConfirm, onRemove });
  const requestedActionRef = useRef<"onConfirm" | "onRemove" | null>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  actionsRef.current = { onConfirm, onRemove };
  const busy = isPending || closingToConfirm;

  useEffect(() => {
    if (open || !requestedActionRef.current) return;

    let cancelled = false;
    const finish = () => {
      const action = requestedActionRef.current;
      if (cancelled || !action) return;
      requestedActionRef.current = null;
      setClosingToConfirm(false);
      void actionsRef.current[action]?.();
    };

    const node = contentRef.current;
    const animations =
      node && typeof node.getAnimations === "function"
        ? node
            .getAnimations()
            .filter((animation) => animation.playState !== "finished")
        : [];

    if (animations.length === 0) {
      finish();
      return;
    }

    const timeout = window.setTimeout(finish, POPOVER_CLOSE_FALLBACK_MS);
    void Promise.all(
      animations.map((animation) => animation.finished.catch(() => undefined)),
    ).then(() => {
      window.clearTimeout(timeout);
      finish();
    });

    return () => {
      cancelled = true;
      window.clearTimeout(timeout);
    };
  }, [open]);

  const handleConfirm = () => {
    if (requestedActionRef.current || busy) return;
    requestedActionRef.current = showRemove ? "onRemove" : "onConfirm";
    setClosingToConfirm(true);
    setOpen(false);
  };

  return (
    <div
      className={cn(
        "relative z-50 pointer-events-auto opacity-100 transition-opacity duration-300",
        !open &&
          "md:pointer-events-none md:opacity-0 md:group-hover:pointer-events-auto md:group-hover:opacity-100 md:focus-within:pointer-events-auto md:focus-within:opacity-100",
        className,
      )}
      onPointerDown={(event) => {
        event.stopPropagation();
      }}
    >
      <Popover
        open={open}
        onOpenChange={(nextOpen) => {
          if (requestedActionRef.current) return;
          if (nextOpen) setShowRemove(false);
          setOpen(nextOpen);
        }}
      >
        <PopoverTrigger asChild>
          <button
            ref={triggerRef}
            type="button"
            aria-label={`Mark ${title} as complete`}
            className="flex size-8 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-md transition-colors hover:bg-black/70 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-white/50"
          >
            <Check className="size-4" strokeWidth={2.5} />
          </button>
        </PopoverTrigger>
        <PopoverContent
          ref={contentRef}
          align="end"
          className="w-auto p-2.5"
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            contentRef.current
              ?.querySelector<HTMLButtonElement>("button:not([disabled])")
              ?.focus({ preventScroll: true });
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            if (requestedActionRef.current) return;
            triggerRef.current?.focus({ preventScroll: true });
          }}
        >
          <p className="mb-2 text-xs font-medium" aria-live="polite">
            {showRemove ? "Remove from watch history?" : "Mark as complete?"}
          </p>
          <div className="flex items-center justify-end gap-1.5">
            <Button
              type="button"
              size="sm"
              disabled={busy}
              variant={showRemove ? "destructive" : "default"}
              onClick={handleConfirm}
            >
              {showRemove ? "Remove" : "Yes"}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => {
                if (!showRemove && onRemove) setShowRemove(true);
                else setOpen(false);
              }}
            >
              {showRemove ? "Keep" : "No"}
            </Button>
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}
