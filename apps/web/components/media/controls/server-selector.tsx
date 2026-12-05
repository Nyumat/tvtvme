"use client";

import {
  useServerStore,
  videoServers,
  scrapeServer,
  isScrapeServer,
  VIDSRC_MIRROR_APIS,
} from "@/lib/stores/server-store";
import {
  mergeScrapeProviderMenu,
  type ScrapeProviderMenuEntry,
} from "@/lib/scrape/scrape-provider-menu";
import type { ScrapeItem } from "@/lib/scrape/types";
import {
  dualCapabilityEmbedProviderIds,
  embedOnlyProviderIds,
  TMDB_SCRAPE_PROVIDER_OPTIONS,
} from "@/lib/providers/registry";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { MediaItem } from "@/lib/domain/typings";
import type { ScrapePlayerStatus } from "@/hooks/use-scrape";
import {
  useFeatureFlags,
  useFeatureFlagsReady,
} from "@/components/providers/feature-flags-provider";
import {
  getPlaybackModePolicy,
  isAnimeScrapeProviderEnabled,
  isEmbedProviderEnabled,
  isTmdbScrapeProviderEnabled,
  orderVideoServersByMenu,
  getAnimeScrapeProviderMenuOrder,
  getTmdbScrapeProviderMenuOrder,
} from "@/lib/flags/site-flags";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Server,
} from "lucide-react";
import * as React from "react";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { notifyPlaybackPrefetchIntent } from "@/lib/player/prefetch-policy";
import { cn } from "@/lib/utils";

type ScrapeProviderOption = {
  providerId: string;
  name: string;
  group?: "anime" | "tmdb";
};

type PlaybackMenuMode = "direct" | "embed";

export type ServerSelectorPreviewVariant =
  | "proxy-movie"
  | "proxy-anime"
  | "iframe";

const DUAL_EMBED_PICKER_ID = "__dual_embed__";

const EMBED_ONLY_IDS = new Set(embedOnlyProviderIds());
const DUAL_EMBED_IDS = new Set(dualCapabilityEmbedProviderIds());

interface ServerSelectorProps {
  media?: MediaItem;
  mediaType?: "tv" | "movie";
  className?: string;
  onServerSelect?: () => void;
  scrapeStatus?: ScrapePlayerStatus;
  activeScrapeProviderId?: string | null;
  activeScrapeProviderName?: string | null;
  scrapeItems?: ScrapeItem[];
  scrapeProviders?: ScrapeProviderOption[];
  onSelectScrapeProvider?: (providerId: string) => void;
  onFindNextSource?: () => void;
  canFindNextSource?: boolean;
  findNextSourceLabel?: string;
  previewVariant?: ServerSelectorPreviewVariant;
  forcedMenuMode?: PlaybackMenuMode;
  previewSuppressProxyHint?: boolean;
}

function ModeSwitcher({
  mode,
  onModeChange,
  showEmbed,
  proxyFailed,
}: {
  mode: PlaybackMenuMode;
  onModeChange: (mode: PlaybackMenuMode) => void;
  showEmbed: boolean;
  proxyFailed: boolean;
}) {
  return (
    <div className="p-2" onPointerDown={(event) => event.preventDefault()}>
      <div
        role="radiogroup"
        aria-label="Playback mode"
        className={cn(
          "grid gap-1 rounded-lg bg-muted/80 p-1",
          showEmbed ? "grid-cols-2" : "grid-cols-1",
        )}
      >
        <button
          type="button"
          role="radio"
          aria-checked={mode === "direct"}
          aria-label="Proxy"
          onClick={() => onModeChange("direct")}
          className={cn(
            "flex w-full items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-bold transition",
            mode === "direct"
              ? "bg-primary text-primary-foreground shadow-sm"
              : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
          )}
        >
          Proxy
        </button>
        {showEmbed ? (
          <button
            type="button"
            role="radio"
            aria-checked={mode === "embed"}
            onClick={() => onModeChange("embed")}
            className={cn(
              "flex items-center justify-center gap-1.5 rounded-md px-2 py-2 text-xs font-bold transition",
              mode === "embed"
                ? "bg-primary text-primary-foreground shadow-sm"
                : "text-muted-foreground hover:bg-background/60 hover:text-foreground",
            )}
          >
            Iframe
          </button>
        ) : null}
      </div>
      <p className="mt-2 px-0.5 text-[11px] leading-snug text-muted-foreground">
        {mode === "direct"
          ? proxyFailed
            ? "Every proxy source failed."
            : "Proxy sources. Playback can be unstable."
          : "Iframe sources. May show ads."}
      </p>
    </div>
  );
}

export function ServerSelector({
  className,
  onServerSelect,
  scrapeStatus = "idle",
  activeScrapeProviderId,
  activeScrapeProviderName,
  scrapeItems = [],
  scrapeProviders = [],
  onSelectScrapeProvider,
  onFindNextSource,
  canFindNextSource = false,
  findNextSourceLabel = "Try next source",
  previewVariant,
  forcedMenuMode,
}: ServerSelectorProps) {
  const isPreview = previewVariant !== undefined;
  const previewPanelMode: PlaybackMenuMode | null = previewVariant
    ? previewVariant === "iframe"
      ? "embed"
      : "direct"
    : null;
  const [detailServerId, setDetailServerId] = React.useState<string>();
  const {
    selectedServer,
    setSelectedServer,
    getServerOverride,
    vidnestContentType,
    setVidnestContentType,
    vidsrcApi,
    setVidsrcApi,
    unavailableServerIds,
  } = useServerStore();
  const playbackAudio = useAppSettingsStore((state) => state.playbackAudio);
  const setPlaybackAudio = useAppSettingsStore(
    (state) => state.setPlaybackAudio,
  );
  const setNoAdsMode = useAppSettingsStore((state) => state.setNoAdsMode);
  const flags = useFeatureFlags();
  const flagsReady = useFeatureFlagsReady();
  const playbackPolicy = getPlaybackModePolicy(flags);
  // Defaults seed playback elsewhere; the selector reflects the actual source.
  const playbackModeLocked = !flagsReady || flags.locks.playbackMode;
  const isScrapeActive = isScrapeServer(selectedServer);
  // An embed server is the iframe tab, even when the site default is proxy.
  const menuMode: PlaybackMenuMode =
    previewPanelMode ??
    forcedMenuMode ??
    (playbackPolicy === "proxy"
      ? "direct"
      : playbackPolicy === "iframe"
        ? "embed"
        : isScrapeActive
          ? "direct"
          : "embed");
  const showEmbedMode = isPreview || (flagsReady && playbackPolicy !== "proxy");

  React.useEffect(() => {
    if (!previewVariant || previewVariant === "iframe") {
      return;
    }
    setSelectedServer(scrapeServer);
  }, [previewVariant, setSelectedServer]);

  const directStreamProviders = React.useMemo<ScrapeProviderOption[]>(() => {
    const base =
      scrapeProviders.length > 0
        ? scrapeProviders
        : TMDB_SCRAPE_PROVIDER_OPTIONS;
    const animeOrder = getAnimeScrapeProviderMenuOrder(flags);
    const tmdbOrder = getTmdbScrapeProviderMenuOrder(flags);
    const byId = new Map(
      base.map((provider) => [provider.providerId, provider]),
    );

    const orderProviders = (
      order: readonly string[],
      group?: ScrapeProviderOption["group"],
    ) =>
      order
        .map((providerId) => byId.get(providerId))
        .filter((provider): provider is ScrapeProviderOption => {
          if (!provider) {
            return false;
          }
          if (group && (!("group" in provider) || provider.group !== group)) {
            return false;
          }
          if ("group" in provider && provider.group === "anime") {
            return isAnimeScrapeProviderEnabled(flags, provider.providerId);
          }
          return isTmdbScrapeProviderEnabled(flags, provider.providerId);
        });

    const hasAnimeGroup = base.some(
      (provider) => "group" in provider && provider.group === "anime",
    );
    if (hasAnimeGroup) {
      return [
        ...orderProviders(animeOrder, "anime"),
        ...orderProviders(tmdbOrder, "tmdb"),
      ];
    }

    return orderProviders(tmdbOrder);
  }, [flags, scrapeProviders]);

  const sortedEmbedServers = React.useMemo(() => {
    const ordered = orderVideoServersByMenu(flags, videoServers);
    return ordered.filter((server) => isEmbedProviderEnabled(flags, server.id));
  }, [flags]);

  const directStreamMenuItems = React.useMemo(
    () =>
      mergeScrapeProviderMenu(
        directStreamProviders,
        scrapeItems,
        activeScrapeProviderId,
      ),
    [activeScrapeProviderId, directStreamProviders, scrapeItems],
  );

  const embedOnlyServers = React.useMemo(
    () => sortedEmbedServers.filter((server) => EMBED_ONLY_IDS.has(server.id)),
    [sortedEmbedServers],
  );

  const dualEmbedServers = React.useMemo(
    () => sortedEmbedServers.filter((server) => DUAL_EMBED_IDS.has(server.id)),
    [sortedEmbedServers],
  );

  const isServerEnabled = (serverId: string): boolean => {
    if (unavailableServerIds.includes(serverId)) return false;
    const override = getServerOverride(serverId);
    if (!override) return true;
    return override.isAvailable;
  };

  const handleServerChange = (serverId: string) => {
    const server =
      serverId === scrapeServer.id
        ? scrapeServer
        : videoServers.find((s) => s.id === serverId);
    if (!server) return;
    setSelectedServer(server, {
      userInitiated: true,
      policyGenerationAtChoice: flags.policyGeneration,
    });
    // Keep the no-ads flag in step with the source the user picked so embed
    // playback isn't gated off after switching from the proxy tab.
    setNoAdsMode(isScrapeServer(server));
    onServerSelect?.();
  };

  const handleModeChange = (mode: PlaybackMenuMode) => {
    if (playbackModeLocked || playbackPolicy !== "choice") return;
    if (mode === "direct" && !isScrapeActive) {
      handleServerChange(scrapeServer.id);
    } else if (mode === "embed" && isScrapeActive) {
      const server = sortedEmbedServers.find((entry) =>
        isServerEnabled(entry.id),
      );
      if (server) handleServerChange(server.id);
    }
  };

  const detailServer = detailServerId
    ? videoServers.find((server) => server.id === detailServerId)
    : undefined;

  const keepMenuOpen = (event: Event) => event.preventDefault();

  const currentSourceLabel = (() => {
    if (isPreview) {
      if (previewVariant === "iframe") {
        return sortedEmbedServers[0]?.name ?? "Embed";
      }
      return directStreamMenuItems[0]?.name ?? "Proxy";
    }

    if (isScrapeActive && activeScrapeProviderName) {
      return activeScrapeProviderName;
    }

    if (isScrapeActive) {
      return "Proxy";
    }

    return selectedServer.name;
  })();

  const proxySourcesFailed = scrapeStatus === "error";
  const triggerTitle = currentSourceLabel;

  const serverHasOptions = (serverId: string) =>
    serverId === "vidnest" || serverId === "vidsrc-mirror";

  const renderEmbedServerItem = (
    server: (typeof videoServers)[number],
    options?: { isFirst?: boolean; isLast?: boolean },
  ) => {
    const hasOptions = serverHasOptions(server.id);
    const enabled = isServerEnabled(server.id);
    const isSelected = selectedServer.id === server.id && !isScrapeActive;

    return (
      <DropdownMenuItem
        key={server.id}
        onSelect={(event) => {
          if (!enabled) {
            event.preventDefault();
            return;
          }

          if (hasOptions) {
            event.preventDefault();
            setDetailServerId(server.id);
            return;
          }

          handleServerChange(server.id);
        }}
        aria-current={isSelected ? "true" : undefined}
        className={cn(
          "flex min-h-11 cursor-pointer items-center justify-between gap-3 rounded-md px-3 py-2",
          options?.isFirst && "rounded-t-md",
          options?.isLast && "rounded-b-md",
          isSelected && "bg-accent/60",
        )}
        disabled={!enabled}
      >
        <span className="truncate font-medium">{server.name}</span>
        {hasOptions ? (
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground" />
        ) : null}
      </DropdownMenuItem>
    );
  };

  const renderDirectStreamPanel = () => {
    const animeProviders = directStreamMenuItems.filter(
      (provider) => provider.group !== "tmdb",
    );
    const tmdbProviders = directStreamMenuItems.filter(
      (provider) => provider.group === "tmdb",
    );
    const hasGroups =
      animeProviders.length > 0 &&
      tmdbProviders.length > 0 &&
      directStreamMenuItems.some((provider) => provider.group);

    const renderProviderItem = (provider: ScrapeProviderMenuEntry) => {
      const isActive =
        isScrapeActive && activeScrapeProviderId === provider.providerId;

      return (
        <DropdownMenuItem
          key={provider.providerId}
          aria-current={isActive ? "true" : undefined}
          onSelect={() => {
            if (!isScrapeActive) {
              handleServerChange(scrapeServer.id);
            }
            onSelectScrapeProvider?.(provider.providerId);
          }}
          className={cn(
            "flex min-h-11 cursor-pointer items-center rounded-md px-3 py-2",
            isActive && "bg-accent/60 font-semibold",
          )}
        >
          <span className="truncate font-medium">{provider.name}</span>
        </DropdownMenuItem>
      );
    };

    return (
      <div className="px-1 pb-1">
        {hasGroups ? (
          <>
            <DropdownMenuLabel className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Anime sources
            </DropdownMenuLabel>
            {animeProviders.map((provider) => renderProviderItem(provider))}
            <DropdownMenuSeparator />
            <DropdownMenuLabel className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              Movies & TV
            </DropdownMenuLabel>
            {tmdbProviders.map((provider) => renderProviderItem(provider))}
          </>
        ) : directStreamMenuItems.length > 0 ? (
          directStreamMenuItems.map((provider) => renderProviderItem(provider))
        ) : (
          <p className="px-2 py-3 text-xs text-muted-foreground">
            No enabled proxy sources. Turn providers on in settings.
          </p>
        )}
        {canFindNextSource && onFindNextSource ? (
          <DropdownMenuItem
            onSelect={onFindNextSource}
            className="mt-0.5 flex cursor-pointer items-center gap-2 rounded-none py-2 font-medium text-muted-foreground"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>{findNextSourceLabel}</span>
          </DropdownMenuItem>
        ) : null}
      </div>
    );
  };

  const renderEmbedPanel = () => {
    const embedOnlyCount = embedOnlyServers.length;
    const hasMoreEmbedServers = dualEmbedServers.length > 0;

    return (
      <div className="px-1 pb-1">
        {embedOnlyServers.length > 0 ? (
          embedOnlyServers.map((server, index) =>
            renderEmbedServerItem(server, {
              isFirst: index === 0,
              isLast: index === embedOnlyCount - 1 && !hasMoreEmbedServers,
            }),
          )
        ) : (
          <p className="px-2 py-3 text-xs text-muted-foreground">
            No enabled iframe sources. Turn providers on in settings.
          </p>
        )}
        {dualEmbedServers.length > 0 ? (
          <DropdownMenuItem
            onSelect={(event) => {
              event.preventDefault();
              setDetailServerId(DUAL_EMBED_PICKER_ID);
            }}
            aria-current={
              !isScrapeActive && DUAL_EMBED_IDS.has(selectedServer.id)
                ? "true"
                : undefined
            }
            className={cn(
              "flex cursor-pointer items-center justify-between rounded-b-md rounded-none py-2 text-muted-foreground",
              !isScrapeActive &&
                DUAL_EMBED_IDS.has(selectedServer.id) &&
                "bg-accent/60 text-foreground",
            )}
          >
            <span className="font-medium">More</span>
            <ChevronRight className="h-4 w-4" />
          </DropdownMenuItem>
        ) : null}
      </div>
    );
  };

  const renderServerDetailPanel = (server: (typeof videoServers)[number]) => (
    <>
      <DropdownMenuItem
        onSelect={(event) => {
          event.preventDefault();
          setDetailServerId(undefined);
        }}
        className="flex cursor-pointer items-center gap-2 py-2 text-muted-foreground"
      >
        <ChevronLeft className="h-4 w-4" />
        Back
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuItem
        aria-current={
          selectedServer.id === server.id && !isScrapeActive
            ? "true"
            : undefined
        }
        onSelect={() => handleServerChange(server.id)}
        className={cn(
          "flex cursor-pointer items-center py-2",
          selectedServer.id === server.id &&
            !isScrapeActive &&
            "bg-accent/60 font-semibold",
        )}
        disabled={!isServerEnabled(server.id)}
      >
        <span className="font-medium">{server.name}</span>
      </DropdownMenuItem>
      {server.id === "vidnest" && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Content
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={vidnestContentType}
            onValueChange={(value) =>
              setVidnestContentType(value as typeof vidnestContentType)
            }
          >
            <DropdownMenuRadioItem value="movie" onSelect={keepMenuOpen}>
              Movie
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="tv" onSelect={keepMenuOpen}>
              TV show
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="anime" onSelect={keepMenuOpen}>
              Anime
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="animepahe" onSelect={keepMenuOpen}>
              AnimePahe
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </>
      )}
      {server.id === "vidsrc-mirror" && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            API
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={vidsrcApi}
            onValueChange={(value) => setVidsrcApi(value as typeof vidsrcApi)}
          >
            {VIDSRC_MIRROR_APIS.map((api) => (
              <DropdownMenuRadioItem
                key={api.value}
                value={api.value}
                onSelect={keepMenuOpen}
              >
                {api.label}
              </DropdownMenuRadioItem>
            ))}
          </DropdownMenuRadioGroup>
        </>
      )}
      {(vidnestContentType === "anime" ||
        vidnestContentType === "animepahe") && (
        <>
          <DropdownMenuSeparator />
          <DropdownMenuLabel className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            Anime audio
          </DropdownMenuLabel>
          <DropdownMenuRadioGroup
            value={playbackAudio}
            onValueChange={(value) =>
              setPlaybackAudio(value as typeof playbackAudio)
            }
          >
            <DropdownMenuRadioItem value="sub" onSelect={keepMenuOpen}>
              Subbed anime
            </DropdownMenuRadioItem>
            <DropdownMenuRadioItem value="dub" onSelect={keepMenuOpen}>
              Dubbed anime
            </DropdownMenuRadioItem>
          </DropdownMenuRadioGroup>
        </>
      )}
    </>
  );

  const renderDualEmbedPicker = () => (
    <>
      <DropdownMenuItem
        onSelect={(event) => {
          event.preventDefault();
          setDetailServerId(undefined);
        }}
        className="flex cursor-pointer items-center gap-2 py-2 text-muted-foreground"
      >
        <ChevronLeft className="h-4 w-4" />
        Embed players
      </DropdownMenuItem>
      <DropdownMenuSeparator />
      <DropdownMenuLabel className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
        Also as embed
      </DropdownMenuLabel>
      {dualEmbedServers.map((server, index) =>
        renderEmbedServerItem(server, {
          isFirst: index === 0,
          isLast: index === dualEmbedServers.length - 1,
        }),
      )}
    </>
  );

  const renderRootMenu = () => {
    const panelMode = previewPanelMode ?? menuMode;
    const showDirectPanel = isPreview
      ? panelMode === "direct"
      : panelMode === "direct" || !showEmbedMode;
    const showModeSwitcher =
      !playbackModeLocked && !forcedMenuMode && !isPreview;

    return (
      <>
        <DropdownMenuLabel className="px-3 pb-1 pt-3 text-sm">
          Choose a source
        </DropdownMenuLabel>
        {showModeSwitcher ? (
          <ModeSwitcher
            mode={menuMode}
            onModeChange={handleModeChange}
            showEmbed={showEmbedMode}
            proxyFailed={proxySourcesFailed}
          />
        ) : null}
        {showModeSwitcher ? <DropdownMenuSeparator /> : null}
        <div className="max-h-[min(52vh,18rem)] overflow-y-auto">
          {showDirectPanel ? renderDirectStreamPanel() : renderEmbedPanel()}
        </div>
      </>
    );
  };

  return (
    <DropdownMenu
      modal={!isPreview}
      onOpenChange={(open) => {
        if (open) notifyPlaybackPrefetchIntent();
        if (!open) {
          setDetailServerId(undefined);
        }
      }}
    >
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          title={triggerTitle}
          aria-label="Switch source"
          onPointerEnter={notifyPlaybackPrefetchIntent}
          onFocus={notifyPlaybackPrefetchIntent}
          className={cn(
            "relative flex min-h-11 items-center gap-2 rounded-lg border border-white/30 bg-black/60 px-3 py-2 font-medium text-white transition-colors hover:bg-black/80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white",
            className,
          )}
        >
          <Server className="h-4 w-4 shrink-0" />
          <span className="max-w-40 truncate text-sm">
            {currentSourceLabel}
          </span>
          <ChevronDown className="h-3.5 w-3.5 shrink-0 opacity-70" />
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent
        align="end"
        className="w-72 max-w-[calc(100vw-2rem)] max-h-[var(--radix-dropdown-menu-content-available-height)] overflow-y-auto p-0"
      >
        {detailServerId === DUAL_EMBED_PICKER_ID
          ? renderDualEmbedPicker()
          : detailServer
            ? renderServerDetailPanel(detailServer)
            : renderRootMenu()}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
