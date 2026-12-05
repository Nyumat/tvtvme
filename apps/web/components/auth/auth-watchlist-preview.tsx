"use client";

import { cn } from "@/lib/utils";
import { tmdbImage } from "@/tmdb/utils";
import { useReducedMotion } from "framer-motion";
import { Bookmark, BookmarkCheck, Check, Play } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useState, type KeyboardEvent } from "react";
import { toast } from "sonner";

type PreviewTitle = {
  key: string;
  title: string;
  poster: string;
  href: string;
  badge?: string;
  season?: number;
  episode?: number;
  resume?: string;
  runtime?: string;
  progress?: number;
};

const watchlistTitles: PreviewTitle[] = [
  {
    key: "avatar",
    title: "Avatar: The Way of Water",
    poster: "/t6HIqrRAclMCA60NsSmeqe9RmNV.jpg",
    href: "/movies/76600",
  },
  {
    key: "mission-impossible",
    title: "Mission: Impossible - Dead Reckoning",
    poster: "/NNxYkU70HPurnNCSiCjYAmacwm.jpg",
    href: "/movies/575264",
  },
  {
    key: "guardians",
    title: "Guardians of the Galaxy Vol. 3",
    poster: "/r2J02Z2OpNTctfOSN1Ydgii51I3.jpg",
    href: "/movies/447365",
  },
  {
    key: "fall-guy",
    title: "The Fall Guy",
    poster: "/tSz1qsmSJon0rqjHBxXZmrotuse.jpg",
    href: "/movies/746036",
  },
  {
    key: "dune",
    title: "Dune: Part Two",
    poster: "/1pdfLvkbY9ohJlCjQH2CZjjYVvJ.jpg",
    href: "/movies/693134",
  },
  {
    key: "inside-out",
    title: "Inside Out 2",
    poster: "/vpnVM9B6NMmQpWeZvzLvDESb2QY.jpg",
    href: "/movies/1022789",
  },
  {
    key: "batman",
    title: "The Batman",
    poster: "/74xTEgt7R36Fpooo50r9T25onhq.jpg",
    href: "/movies/414906",
  },
  {
    key: "spider-verse",
    title: "Spider-Man: Across the Spider-Verse",
    poster: "/8Vt6mWEReuy4Of61Lnj5Xj704m8.jpg",
    href: "/movies/569094",
  },
  {
    key: "oppenheimer",
    title: "Oppenheimer",
    poster: "/8Gxv8gSFCU0XGDykEGv7zR1n2ua.jpg",
    href: "/movies/872585",
  },
  {
    key: "interstellar",
    title: "Interstellar",
    poster: "/gEU2QniE6E77NI6lCU6MxlNBvIx.jpg",
    href: "/movies/157336",
  },
  {
    key: "eeaao",
    title: "Everything Everywhere All at Once",
    poster: "/w3LxiVYdWWRvEVdn5RYq6jIqkb1.jpg",
    href: "/movies/545611",
  },
  {
    key: "godzilla",
    title: "Godzilla Minus One",
    poster: "/hkxxMIGaiCTmrEArK7J56JTKUlB.jpg",
    href: "/movies/940721",
  },
  {
    key: "wild-robot",
    title: "The Wild Robot",
    poster: "/wTnV3PCVW5O92JMrFvvrRcV39RU.jpg",
    href: "/movies/1184918",
  },
  {
    key: "barbie",
    title: "Barbie",
    poster: "/iuFNMS8U5cb6xfzi51Dbkovj7vM.jpg",
    href: "/movies/346698",
  },
  {
    key: "top-gun",
    title: "Top Gun: Maverick",
    poster: "/62HCnUTziyWcpDaBO2i1DX17ljH.jpg",
    href: "/movies/361743",
  },
  {
    key: "mario",
    title: "The Super Mario Bros. Movie",
    poster: "/qNBAXBIQlnOThrVvA6mA2B5ggV6.jpg",
    href: "/movies/502356",
  },
];

const continueTitle: PreviewTitle = {
  key: "stranger-things",
  title: "Stranger Things",
  poster: "/49WJfeN0moxb9IPfGn8AIqMGskD.jpg",
  href: "/tvshows/66732",
  badge: "S4 E7",
  season: 4,
  episode: 7,
  resume: "41:08",
  runtime: "1h 38m",
  progress: (41 * 60 + 8) / (98 * 60),
};

const catalog = [continueTitle, ...watchlistTitles];

const playHref = (item: PreviewTitle) => {
  const params = new URLSearchParams();
  if (item.season && item.episode) {
    params.set("season", String(item.season));
    params.set("episode", String(item.episode));
  }
  params.set("autoplay", "true");
  return `${item.href}?${params.toString()}`;
};

export function AuthWatchlistPreview() {
  const reduceMotion = useReducedMotion() === true;
  const [activeKey, setActiveKey] = useState(continueTitle.key);
  const [savedKeys, setSavedKeys] = useState(
    () => new Set(watchlistTitles.map((item) => item.key)),
  );

  const active =
    catalog.find((item) => item.key === activeKey) ?? continueTitle;
  const rail = watchlistTitles;
  const saved = savedKeys.has(active.key);

  const toggleSaved = () => {
    const removing = savedKeys.has(active.key);
    setSavedKeys((current) => {
      const next = new Set(current);
      if (removing) next.delete(active.key);
      else next.add(active.key);
      return next;
    });
    if (removing) {
      toast.success("Removed from watchlist");
      return;
    }
    toast.success(
      active.season && active.episode
        ? `Saved to Watching (S${active.season}:E${active.episode})`
        : "Saved to Plan to Watch",
    );
  };

  const onRailKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const order = [continueTitle, ...rail];
    const index = Math.max(
      0,
      order.findIndex((item) => item.key === active.key),
    );
    event.preventDefault();
    if (order.length < 2) return;
    const delta = event.key === "ArrowRight" ? 1 : -1;
    const next = order[(index + delta + order.length) % order.length];
    if (next) setActiveKey(next.key);
  };

  return (
    <div className="mt-9 max-w-[34rem] overflow-hidden rounded-2xl border border-white/12 bg-black/30 p-4 shadow-[0_24px_70px_rgba(0,0,0,0.38)] backdrop-blur-md">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-white">My Watchlist</p>
          <p className="mt-0.5 text-xs text-zinc-400">Popular picks saved</p>
        </div>
        <div
          aria-live="polite"
          className="flex shrink-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-xs font-medium text-zinc-200"
        >
          <Check className="size-3.5 text-sky-200" />
          Synced
        </div>
      </div>

      <div className="relative -mx-4 overflow-hidden">
        <div className="pointer-events-none absolute inset-y-0 left-0 z-10 w-12 bg-linear-to-r from-black/80 to-transparent" />
        <div className="pointer-events-none absolute inset-y-0 right-0 z-10 w-12 bg-linear-to-l from-black/80 to-transparent" />
        <div
          role="listbox"
          aria-label="Saved titles"
          aria-activedescendant={
            rail.some((item) => item.key === active.key)
              ? `auth-preview-${active.key}`
              : undefined
          }
          tabIndex={0}
          onKeyDown={onRailKeyDown}
          className={cn(
            "flex focus-visible:outline-hidden",
            reduceMotion
              ? "w-full gap-3 overflow-x-auto px-4 pb-1"
              : "w-max motion-safe:animate-[auth-poster-marquee_32s_linear_infinite]",
          )}
        >
          {(reduceMotion ? [rail] : [rail, rail]).map((copy, copyIndex) => (
            <div
              key={copyIndex}
              role="presentation"
              aria-hidden={copyIndex > 0 ? true : undefined}
              className="flex"
            >
              {copy.map((item) => {
                const selected = item.key === active.key;
                return (
                  <button
                    key={`${item.key}-${copyIndex}`}
                    id={
                      copyIndex === 0 ? `auth-preview-${item.key}` : undefined
                    }
                    type="button"
                    role="option"
                    aria-selected={selected}
                    aria-label={item.title}
                    tabIndex={-1}
                    onClick={() => setActiveKey(item.key)}
                    className="relative mr-3 aspect-poster w-20 shrink-0 overflow-hidden rounded-xl border border-white/10 bg-zinc-900"
                  >
                    <Image
                      src={tmdbImage.posterDirect(item.poster, "w342")}
                      alt=""
                      fill
                      sizes="80px"
                      className="object-cover"
                    />
                    <span
                      className={cn(
                        "pointer-events-none absolute inset-0 rounded-[inherit] ring-2 ring-inset",
                        selected ? "ring-sky-300" : "ring-transparent",
                      )}
                    />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      <div className="mt-4 flex items-center gap-3 rounded-xl border border-white/10 bg-white/[0.04] p-3">
        <div className="relative aspect-poster w-12 shrink-0 overflow-hidden rounded-full bg-zinc-900">
          <Image
            src={tmdbImage.posterDirect(active.poster, "w185")}
            alt=""
            fill
            sizes="48px"
            className="object-cover"
          />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <p className="truncate text-sm font-medium text-white">
              {active.title}
            </p>
            {active.badge ? (
              <span className="shrink-0 rounded-md border border-white/10 bg-white/[0.05] px-1.5 py-0.5 text-[10px] font-semibold text-zinc-200">
                {active.badge}
              </span>
            ) : null}
          </div>
          {active.resume ? (
            <div className="mt-1 flex items-center gap-2 text-xs text-zinc-400">
              <span>Resume at {active.resume}</span>
              <span className="size-1 rounded-full bg-zinc-600" />
              <span>{active.runtime}</span>
            </div>
          ) : null}
          {active.progress != null ? (
            <div
              className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/10"
              aria-hidden
            >
              <div
                className="h-full rounded-full bg-sky-300/80"
                style={{ width: `${Math.round(active.progress * 100)}%` }}
              />
            </div>
          ) : null}
        </div>
        <Link
          href={playHref(active)}
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-white hover:bg-white/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sky-300"
          aria-label={`Play ${active.title}`}
        >
          <Play className="ml-0.5 size-4 fill-current" />
        </Link>
        <button
          type="button"
          aria-pressed={saved}
          aria-label={saved ? "Remove from watchlist" : "Add to watchlist"}
          onClick={toggleSaved}
          className="flex size-9 shrink-0 cursor-pointer items-center justify-center rounded-full text-white hover:bg-white/10 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-sky-300"
        >
          {saved ? (
            <BookmarkCheck className="size-4" />
          ) : (
            <Bookmark className="size-4" />
          )}
        </button>
      </div>
    </div>
  );
}
