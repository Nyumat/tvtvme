"use client";

import {
  ChevronLeft,
  ChevronRight,
  RefreshCw,
  Search,
  Star,
  Tv,
} from "lucide-react";
import { useEffect, useMemo, useState } from "react";

import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  browseFacetOptions,
  channelProvider,
  filterLiveChannels,
  type LiveBrowseSort,
} from "@/lib/live/guide-browse";
import {
  dedupeLivePrograms,
  getProgramPosition,
  GUIDE_HORIZON_MS,
  GUIDE_WINDOW_MS,
  HALF_HOUR_MS,
  isProgramOnNow,
  sortListedScheduleFirst,
} from "@/lib/live/program-guide";
import type { LiveChannel, LiveChannelsResponse } from "@/lib/live/types";
import { readStorageItem, writeStorageItem } from "@/lib/storage/legacy-key";
import { cn } from "@/lib/utils";

const FAVORITES_KEY = "tvtvme.live.favorites";
const RECENTS_KEY = "tvtvme.live.recents";
const PAGE_SIZES = [40, 80, 160] as const;
const MAX_GUIDE_OFFSET = GUIDE_HORIZON_MS / GUIDE_WINDOW_MS - 1;

const formatTime = (time: number) =>
  new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit",
  }).format(time);

const formatGuideContext = (start: number, end: number, now: number) => {
  const today = new Date(now);
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const formatDay = (time: number) => {
    const date = new Date(time);
    if (date.toDateString() === today.toDateString()) return "Today";
    if (date.toDateString() === tomorrow.toDateString()) return "Tomorrow";
    return new Intl.DateTimeFormat(undefined, {
      month: "short",
      day: "numeric",
    }).format(date);
  };
  const formatter = new Intl.DateTimeFormat(undefined, {
    timeZoneName: "short",
  });
  const formatZone = (time: number) =>
    formatter.formatToParts(time).find((part) => part.type === "timeZoneName")
      ?.value;
  const firstDay = formatDay(start);
  const lastDay = formatDay(end - 1);
  const firstZone = formatZone(start);
  const lastZone = formatZone(end - 1);
  const day = firstDay === lastDay ? firstDay : `${firstDay} – ${lastDay}`;
  const zone =
    firstZone === lastZone ? firstZone : `${firstZone} – ${lastZone}`;
  return {
    label: [day, zone].filter(Boolean).join(" · "),
    timeZone: formatter.resolvedOptions().timeZone,
  };
};

const readStoredIds = (key: string) => {
  try {
    const parsed = JSON.parse(
      readStorageItem(localStorage, key) ?? "[]",
    ) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === "string")
      : [];
  } catch {
    return [];
  }
};

const writeStoredIds = (key: string, ids: string[]) => {
  writeStorageItem(localStorage, key, JSON.stringify(ids));
};

type Props = {
  channels: LiveChannel[];
  loadingMore?: boolean;
  refreshing: boolean;
  onRefresh: () => void;
  categories: LiveChannelsResponse["categories"];
  selectedChannelId: string | null;
  onSelectChannel: (channel: LiveChannel) => void;
};

type BrowseMode = "guide" | "channels";

export function LiveProgramGuide({
  channels,
  loadingMore = false,
  refreshing,
  onRefresh,
  categories,
  selectedChannelId,
  onSelectChannel,
}: Props) {
  const [now, setNow] = useState(0);
  const [offset, setOffset] = useState(0);
  const [visibleCount, setVisibleCount] = useState<number>(PAGE_SIZES[0]);
  const [pageSize, setPageSize] = useState<number>(PAGE_SIZES[0]);
  const [mode, setMode] = useState<BrowseMode>("guide");
  const [searchInput, setSearchInput] = useState("");
  const [query, setQuery] = useState("");
  const [category, setCategory] = useState("all");
  const [provider, setProvider] = useState("all");
  const [country, setCountry] = useState("all");
  const [sort, setSort] = useState<LiveBrowseSort>("schedule");
  const [epgOnly, setEpgOnly] = useState(false);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [recentsOnly, setRecentsOnly] = useState(false);
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [recentIds, setRecentIds] = useState<string[]>([]);

  useEffect(() => {
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    setFavoriteIds(readStoredIds(FAVORITES_KEY));
    setRecentIds(readStoredIds(RECENTS_KEY));
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(
      () => setQuery(searchInput.trim().toLowerCase()),
      180,
    );
    return () => window.clearTimeout(timer);
  }, [searchInput]);

  const providers = useMemo(
    () => browseFacetOptions(channels, "provider"),
    [channels],
  );
  const countries = useMemo(
    () => browseFacetOptions(channels, "country"),
    [channels],
  );
  const favoriteSet = useMemo(() => new Set(favoriteIds), [favoriteIds]);
  const filtered = useMemo(
    () =>
      filterLiveChannels(channels, {
        query,
        category,
        provider,
        country,
        epgOnly,
        favoritesOnly,
        recentsOnly,
        favoriteIds: favoriteSet,
        recentIds,
        sort,
      }),
    [
      category,
      channels,
      country,
      epgOnly,
      favoriteSet,
      favoritesOnly,
      provider,
      query,
      recentIds,
      recentsOnly,
      sort,
    ],
  );

  const start =
    Math.floor(now / HALF_HOUR_MS) * HALF_HOUR_MS + offset * GUIDE_WINDOW_MS;
  const end = start + GUIDE_WINDOW_MS;
  const guideContext = now > 0 ? formatGuideContext(start, end, now) : null;
  const orderedChannels = useMemo(() => {
    if (sort !== "schedule" || now === 0 || mode === "channels") {
      return filtered;
    }

    return sortListedScheduleFirst(filtered, start, end);
  }, [end, filtered, mode, now, sort, start]);
  const visible = orderedChannels.slice(0, visibleCount);
  const hiddenCount = Math.max(0, orderedChannels.length - visible.length);
  const nowInWindow = offset === 0 && now >= start && now < end;
  const nowLeft = ((now - start) / GUIDE_WINDOW_MS) * 100;
  const filtersActive =
    Boolean(query) ||
    category !== "all" ||
    provider !== "all" ||
    country !== "all" ||
    epgOnly ||
    favoritesOnly ||
    recentsOnly;

  const resetWindow = () => setVisibleCount(pageSize);

  const toggleFavorite = (channelId: string) => {
    setFavoriteIds((current) => {
      const next = current.includes(channelId)
        ? current.filter((id) => id !== channelId)
        : [...current, channelId];
      writeStoredIds(FAVORITES_KEY, next);
      return next;
    });
  };

  const selectChannel = (channel: LiveChannel) => {
    setRecentIds((current) => {
      const next = [
        channel.id,
        ...current.filter((id) => id !== channel.id),
      ].slice(0, 24);
      writeStoredIds(RECENTS_KEY, next);
      return next;
    });
    onSelectChannel(channel);
  };

  const clearFilters = () => {
    setSearchInput("");
    setQuery("");
    setCategory("all");
    setProvider("all");
    setCountry("all");
    setEpgOnly(false);
    setFavoritesOnly(false);
    setRecentsOnly(false);
    resetWindow();
  };

  return (
    <section
      aria-labelledby="live-guide-heading"
      className="absolute inset-0 flex min-h-0 flex-col overflow-hidden border border-border bg-card"
    >
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b border-border px-3 py-2.5">
        <h2 id="live-guide-heading" className="sr-only">
          Guide
        </h2>
        <p
          className="mr-auto min-h-4 text-xs text-muted-foreground"
          title={guideContext?.timeZone}
        >
          {guideContext?.label}
          <span className="tabular-nums">
            {orderedChannels.length === channels.length
              ? ` · ${orderedChannels.length}`
              : ` · ${orderedChannels.length} of ${channels.length}`}
          </span>
        </p>
        <div
          className="flex rounded-[2px] border border-border p-0.5"
          role="tablist"
          aria-label="Browse mode"
        >
          {(
            [
              ["guide", "Guide"],
              ["channels", "Channels"],
            ] as const
          ).map(([value, label]) => (
            <button
              key={value}
              type="button"
              role="tab"
              aria-selected={mode === value}
              className={cn(
                "h-8 rounded-[2px] px-3 text-xs font-medium text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
                mode === value && "bg-accent text-foreground",
              )}
              onClick={() => {
                setMode(value);
                resetWindow();
              }}
            >
              {label}
            </button>
          ))}
        </div>
        {mode === "guide" ? (
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="rounded-[2px] shadow-none backdrop-blur-none"
              aria-label="Previous two hours"
              disabled={offset === 0}
              onClick={() => setOffset((value) => Math.max(0, value - 1))}
            >
              <ChevronLeft className="size-4" />
            </Button>
            <Button
              variant={offset === 0 ? "secondary" : "ghost"}
              size="sm"
              className="rounded-[2px] shadow-none backdrop-blur-none"
              onClick={() => setOffset(0)}
            >
              Now
            </Button>
            <Button
              variant="ghost"
              size="icon"
              className="rounded-[2px] shadow-none backdrop-blur-none"
              aria-label="Next two hours"
              disabled={offset >= MAX_GUIDE_OFFSET}
              onClick={() =>
                setOffset((value) => Math.min(MAX_GUIDE_OFFSET, value + 1))
              }
            >
              <ChevronRight className="size-4" />
            </Button>
          </div>
        ) : null}
        <Button
          variant="ghost"
          size="icon"
          className="rounded-[2px] shadow-none backdrop-blur-none"
          aria-label="Refresh channels"
          disabled={refreshing}
          onClick={onRefresh}
        >
          <RefreshCw
            className={cn("size-4", refreshing && "motion-safe:animate-spin")}
          />
        </Button>
      </div>

      <div className="flex shrink-0 items-center gap-2 overflow-x-auto border-b border-border px-3 py-2.5">
        <div className="relative w-44 shrink-0">
          <Search className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground" />
          <Input
            aria-label="Search channels"
            placeholder="Search"
            className="h-9 rounded-[2px] border-border bg-transparent pl-9 shadow-none backdrop-blur-none"
            value={searchInput}
            onChange={(event) => {
              setSearchInput(event.target.value);
              resetWindow();
            }}
          />
        </div>
        <FilterSelect
          label="Guide category"
          value={category}
          onChange={(value) => {
            setCategory(value);
            resetWindow();
          }}
          options={[
            ["all", "All categories"],
            ...categories.map(
              (item) => [item.id, item.name] as [string, string],
            ),
          ]}
        />
        <FilterSelect
          label="Channel provider"
          value={provider}
          onChange={(value) => {
            setProvider(value);
            resetWindow();
          }}
          options={[
            ["all", "All providers"],
            ...providers.map(
              ([name, count]) =>
                [name, `${name} (${count})`] as [string, string],
            ),
          ]}
        />
        <FilterSelect
          label="Channel country"
          value={country}
          onChange={(value) => {
            setCountry(value);
            resetWindow();
          }}
          options={[
            ["all", "All countries"],
            ...countries.map(
              ([name, count]) =>
                [name, `${name} (${count})`] as [string, string],
            ),
          ]}
        />
        <FilterSelect
          label="Sort channels"
          value={sort}
          onChange={(value) => {
            setSort(value as LiveBrowseSort);
            resetWindow();
          }}
          options={[
            ["schedule", "On now first"],
            ["name", "Name"],
            ["provider", "Provider"],
            ["country", "Country"],
          ]}
        />
        <FilterSelect
          label="Channels per page"
          value={String(pageSize)}
          onChange={(value) => {
            const next = Number(value);
            setPageSize(next);
            setVisibleCount(next);
          }}
          options={PAGE_SIZES.map(
            (size) => [String(size), `${size} at a time`] as [string, string],
          )}
        />
      </div>

      <div className="flex shrink-0 flex-wrap items-center gap-1.5 border-b border-border px-3 py-2">
        <FilterChip
          pressed={epgOnly}
          label="Has guide"
          onClick={() => {
            setEpgOnly((value) => !value);
            resetWindow();
          }}
        />
        <FilterChip
          pressed={favoritesOnly}
          label="Favorites"
          onClick={() => {
            setFavoritesOnly((value) => !value);
            resetWindow();
          }}
        />
        <FilterChip
          pressed={recentsOnly}
          label="Recent"
          onClick={() => {
            setRecentsOnly((value) => !value);
            resetWindow();
          }}
        />
        {filtersActive ? (
          <button
            type="button"
            className="h-7 rounded-[2px] px-2 text-xs text-muted-foreground underline-offset-2 hover:text-foreground hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
            onClick={clearFilters}
          >
            Clear filters
          </button>
        ) : null}
      </div>

      {orderedChannels.length === 0 ? (
        <div className="h-0 min-h-0 flex-1 overflow-auto p-6 text-sm text-muted-foreground">
          <p>No channels</p>
          {filtersActive ? (
            <button
              type="button"
              className="mt-3 rounded-[2px] bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-ring"
              onClick={clearFilters}
            >
              Clear filters
            </button>
          ) : null}
        </div>
      ) : mode === "channels" ? (
        <div
          className="h-0 min-h-0 flex-1 overflow-auto overscroll-contain"
          tabIndex={0}
          role="region"
          aria-label="Channel list"
        >
          <ul>
            {visible.map((channel) => (
              <ChannelListRow
                key={channel.id}
                channel={channel}
                active={channel.id === selectedChannelId}
                favorite={favoriteSet.has(channel.id)}
                onFavorite={() => toggleFavorite(channel.id)}
                onSelect={() => selectChannel(channel)}
              />
            ))}
          </ul>
        </div>
      ) : (
        <div
          className="h-0 min-h-0 flex-1 overflow-auto overscroll-contain"
          tabIndex={0}
          role="region"
          aria-label="Channel schedule"
        >
          <div className="min-w-[880px]">
            <div className="sticky top-0 z-20 flex h-10 border-b border-border bg-card text-[11px] font-medium uppercase tracking-wide text-muted-foreground">
              <div className="sticky left-0 z-30 flex w-64 shrink-0 items-center border-r border-border bg-card px-3">
                Channel
              </div>
              <div className="relative flex flex-1">
                {[0, 1, 2, 3].map((tick) => (
                  <div
                    key={tick}
                    className="flex w-1/4 items-center border-r border-border px-3 tabular-nums"
                  >
                    {now > 0 ? formatTime(start + tick * HALF_HOUR_MS) : null}
                  </div>
                ))}
                {nowInWindow ? (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-y-0 z-10 w-px bg-primary"
                    style={{ left: `${nowLeft}%` }}
                  >
                    <span className="absolute -left-0.5 top-0 size-1.5 bg-primary" />
                  </span>
                ) : null}
              </div>
            </div>
            {visible.map((channel) => {
              const programs =
                now === 0
                  ? []
                  : dedupeLivePrograms(channel.programs ?? []).flatMap(
                      (program) => {
                        const position = getProgramPosition(
                          program,
                          start,
                          end,
                        );
                        return position ? [{ program, position }] : [];
                      },
                    );
              const active = channel.id === selectedChannelId;
              return (
                <div
                  key={channel.id}
                  className="flex h-20 border-b border-border"
                >
                  <div
                    className={cn(
                      "sticky left-0 z-10 flex w-64 shrink-0 items-stretch border-r border-border bg-card",
                      active && "bg-accent",
                    )}
                  >
                    <button
                      type="button"
                      aria-label={`Play ${channel.name}`}
                      aria-pressed={active}
                      onClick={() => selectChannel(channel)}
                      className="flex min-w-0 flex-1 items-center gap-2 px-2 text-left hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
                    >
                      <ChannelMark channel={channel} />
                      <span className="min-w-0">
                        <span className="line-clamp-2 text-sm font-semibold text-foreground">
                          {channel.name}
                        </span>
                        <span className="mt-0.5 block truncate text-xs text-muted-foreground">
                          {channelProvider(channel)} · {channel.country}
                        </span>
                      </span>
                    </button>
                    <FavoriteButton
                      active={favoriteSet.has(channel.id)}
                      name={channel.name}
                      onClick={() => toggleFavorite(channel.id)}
                    />
                  </div>
                  <div
                    className={cn(
                      "relative min-w-0 flex-1",
                      programs.length === 0 ? "bg-muted/20" : "bg-muted/10",
                    )}
                  >
                    {[1, 2, 3].map((tick) => (
                      <span
                        key={tick}
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 border-l border-border/60"
                        style={{ left: `${tick * 25}%` }}
                      />
                    ))}
                    {nowInWindow ? (
                      <span
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 z-10 w-px bg-primary"
                        style={{ left: `${nowLeft}%` }}
                      />
                    ) : null}
                    {programs.length ? (
                      programs.map(({ program, position }, index) => (
                        <button
                          key={`${program.startsAt}-${program.endsAt}-${index}`}
                          type="button"
                          onClick={() => selectChannel(channel)}
                          aria-label={`${program.title}, ${channel.name}`}
                          title={program.title}
                          className={cn(
                            "absolute top-1.5 bottom-1.5 overflow-hidden border border-border bg-card px-3 text-left hover:bg-accent focus-visible:z-20 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
                            active &&
                              isProgramOnNow(program, now) &&
                              "border-primary bg-accent",
                          )}
                          style={{
                            left: `${position.left}%`,
                            width: `${position.width}%`,
                          }}
                        >
                          <span className="block truncate text-sm font-medium text-foreground">
                            {program.title}
                          </span>
                          <span className="mt-1 block truncate text-xs text-muted-foreground">
                            {program.episodeTitle &&
                            program.episodeTitle !== program.title
                              ? program.episodeTitle
                              : `${formatTime(Date.parse(program.startsAt))} – ${formatTime(Date.parse(program.endsAt))}`}
                          </span>
                        </button>
                      ))
                    ) : (
                      <button
                        type="button"
                        aria-label={`Play ${channel.name}`}
                        onClick={() => selectChannel(channel)}
                        className="h-full w-full hover:bg-accent focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      <div className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-border px-4 py-2.5">
        <p className="min-w-0 text-xs text-muted-foreground">
          <span className="tabular-nums">
            {orderedChannels.length === 0
              ? "0"
              : `1–${visible.length} of ${orderedChannels.length}`}
          </span>
          {loadingMore ? <span role="status"> · Loading channels…</span> : null}
        </p>
        {hiddenCount > 0 ? (
          <Button
            size="sm"
            variant="ghost"
            className="rounded-[2px] shadow-none backdrop-blur-none"
            onClick={() => setVisibleCount((count) => count + pageSize)}
          >
            Load {Math.min(pageSize, hiddenCount)} more
          </Button>
        ) : null}
      </div>
    </section>
  );
}

function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: Array<[string, string]>;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger
        aria-label={label}
        className="h-9 w-40 shrink-0 rounded-[2px] border-border bg-transparent shadow-none backdrop-blur-none"
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map(([optionValue, optionLabel]) => (
          <SelectItem key={optionValue} value={optionValue}>
            {optionLabel}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function FilterChip({
  pressed,
  label,
  onClick,
}: {
  pressed: boolean;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={pressed}
      className={cn(
        "h-7 rounded-[2px] border border-border px-2.5 text-xs font-medium text-muted-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring",
        pressed && "border-foreground/30 bg-accent text-foreground",
      )}
      onClick={onClick}
    >
      {label}
    </button>
  );
}

function ChannelMark({ channel }: { channel: LiveChannel }) {
  const [failed, setFailed] = useState(false);

  if (!channel.logoUrl || failed) {
    return (
      <span className="flex size-8 shrink-0 items-center justify-center bg-muted text-muted-foreground">
        <Tv className="size-3.5" />
      </span>
    );
  }

  return (
    <img
      src={channel.logoUrl}
      alt=""
      className="size-8 shrink-0 bg-muted object-contain"
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
    />
  );
}

function FavoriteButton({
  active,
  name,
  onClick,
}: {
  active: boolean;
  name: string;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      aria-label={active ? `Unfavorite ${name}` : `Favorite ${name}`}
      className="flex w-9 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      onClick={onClick}
    >
      <Star
        className={cn("size-3.5", active && "fill-current text-foreground")}
      />
    </button>
  );
}

function ChannelListRow({
  channel,
  active,
  favorite,
  onFavorite,
  onSelect,
}: {
  channel: LiveChannel;
  active: boolean;
  favorite: boolean;
  onFavorite: () => void;
  onSelect: () => void;
}) {
  return (
    <li
      className={cn(
        "flex items-center gap-2 border-b border-border px-2",
        active && "bg-accent",
      )}
    >
      <button
        type="button"
        onClick={onSelect}
        aria-pressed={active}
        className="flex min-w-0 flex-1 items-center gap-3 py-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
      >
        <ChannelMark channel={channel} />
        <span className="min-w-0">
          <span className="block truncate text-sm font-semibold text-foreground">
            {channel.name}
          </span>
          <span className="block truncate text-xs text-muted-foreground">
            {channelProvider(channel)} · {channel.categoryName} ·{" "}
            {channel.country}
          </span>
        </span>
      </button>
      <FavoriteButton
        active={favorite}
        name={channel.name}
        onClick={onFavorite}
      />
    </li>
  );
}
