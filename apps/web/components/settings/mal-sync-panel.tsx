"use client";

import { Button } from "@/components/ui/button";
import type { MalSyncResult, MalSyncStatusResponse } from "@/lib/mal/types";
import { ChevronDown, Loader2, RefreshCw, Tv, Unlink } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";

export function MalSyncPanel({
  isSignedIn,
  onStatusChange,
}: {
  isSignedIn: boolean;
  onStatusChange?: (status: MalSyncStatusResponse | null) => void;
}) {
  const [status, setStatus] = useState<MalSyncStatusResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isDisconnecting, setIsDisconnecting] = useState(false);
  const [isExpanded, setIsExpanded] = useState(false);

  const fetchStatus = async () => {
    if (!isSignedIn) {
      setLoading(false);
      onStatusChange?.(null);
      return;
    }
    try {
      const res = await fetch("/api/mal/status");
      if (res.ok) {
        const data = await res.json();
        setStatus(data);
        onStatusChange?.(data);
      }
    } catch (err) {
      console.error("Error fetching MAL status:", err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void fetchStatus();
  }, [isSignedIn]);

  const handleConnect = () => {
    window.location.href = "/api/auth/mal/login?callbackUrl=/settings";
  };

  const handleSyncNow = async () => {
    setIsSyncing(true);
    try {
      const res = await fetch("/api/mal/sync", { method: "POST" });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || "Sync failed");
      }
      const result: MalSyncResult = data.result;
      if (result.imported === 0 && result.updated === 0) {
        toast.info("Watchlist is already up to date with MyAnimeList");
      } else {
        toast.success(
          `Synced with MAL: ${result.imported} imported, ${result.updated} updated`,
        );
      }
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to sync MAL watchlist",
      );
    } finally {
      setIsSyncing(false);
    }
  };

  const handleDisconnect = async () => {
    setIsDisconnecting(true);
    try {
      const res = await fetch("/api/mal/status", { method: "DELETE" });
      if (!res.ok) {
        throw new Error("Failed to disconnect");
      }
      setStatus({ connected: false });
      setIsExpanded(false);
      onStatusChange?.({ connected: false });
      toast.success("Disconnected MyAnimeList");
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : "Failed to disconnect MyAnimeList",
      );
    } finally {
      setIsDisconnecting(false);
    }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-4">
        <div className="flex min-w-0 items-start gap-3">
          <Tv className="mt-0.5 size-4 shrink-0 text-zinc-300" aria-hidden />
          <div className="min-w-0 space-y-0.5">
            <p className="text-sm font-medium text-foreground">MyAnimeList</p>
            <p
              className="text-xs text-zinc-400"
              role={loading ? "status" : undefined}
            >
              {loading
                ? "Checking connection…"
                : status?.connected
                  ? `Connected${status.malUsername ? ` as ${status.malUsername}` : ""}`
                  : status?.reauthRequired
                    ? "Connection expired. Reconnect to resume syncing."
                    : "Not connected · Sync your watchlist and anime progress"}
            </p>
          </div>
        </div>
        {loading ? (
          <Loader2
            className="size-4 shrink-0 animate-spin text-zinc-400"
            aria-hidden
          />
        ) : status?.connected ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10 shrink-0 gap-2"
            aria-expanded={isExpanded}
            aria-controls="mal-sync-controls"
            onClick={() => setIsExpanded((expanded) => !expanded)}
          >
            Manage{" "}
            <ChevronDown
              className={`size-3.5 transition-transform ${isExpanded ? "rotate-180" : ""}`}
              aria-hidden
            />
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-10 shrink-0"
            onClick={handleConnect}
          >
            {status?.reauthRequired ? "Reconnect" : "Connect"}
          </Button>
        )}
      </div>
      {status?.connected && isExpanded ? (
        <div
          id="mal-sync-controls"
          className="space-y-3 border-t border-white/8 pt-3"
        >
          <p className="text-xs text-zinc-400">
            Automatic progress scrobbling and watchlist sync are active.
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-10 gap-2"
              onClick={handleSyncNow}
              disabled={isSyncing || isDisconnecting}
            >
              {isSyncing ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="size-3.5" aria-hidden />
              )}
              Sync now
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="min-h-10 gap-2 text-zinc-400 hover:bg-red-500/10 hover:text-red-400"
              onClick={handleDisconnect}
              disabled={isDisconnecting || isSyncing}
            >
              {isDisconnecting ? (
                <Loader2 className="size-3.5 animate-spin" aria-hidden />
              ) : (
                <Unlink className="size-3.5" aria-hidden />
              )}
              Disconnect
            </Button>
          </div>
        </div>
      ) : null}
    </div>
  );
}
