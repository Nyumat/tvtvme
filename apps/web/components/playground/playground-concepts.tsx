"use client";

import { cn } from "@/lib/utils";
import { tmdbImage } from "@/tmdb/utils";
import {
  AlertCircle,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Info,
  KeyRound,
  Link2,
  Loader2,
  Mail,
  Minus,
  Play,
  Plus,
  RotateCcw,
  Search,
  Shield,
  Trash2,
  User,
  X,
} from "lucide-react";
import Image from "next/image";
import { useState, type ReactNode } from "react";

const ART = {
  breakingBad: {
    poster: "/anFx9aTOOYqgS3v7x3R84Kz67ly.jpg",
    backdrop: "/tsRy63Mu5cu8etL1X7ZLyf7UP1M.jpg",
  },
  severance: {
    poster: "/pPHpeI2X1qEd1CS1SeyrdhZ4qnT.jpg",
    backdrop: "/ixgFmf1X59PUZam2qbAfskx2gQr.jpg",
  },
  onePiece: {
    poster: "/dB4EDhre2dsC2kxYDavyKWqLQwi.jpg",
    backdrop: "/2rmK7mnchw9Xr3XdiTFSxTTLXqv.jpg",
  },
  titan: {
    poster: "/hTP1DtLGFamjfu8WqjnuQdP1n4i.jpg",
    backdrop: "/rqbCbjB19amtOtFQbb3K2lgm2zv.jpg",
  },
  bear: {
    poster: "/eKfVzzEazSIjJMrw9ADa2x8ksLz.jpg",
    backdrop: "/aJtG4txtmiRHwAAqENQHZvBs6kY.jpg",
  },
  odyssey: {
    poster: "/5rhTDKUhPYvpdQIijFIs5VoWsON.jpg",
    backdrop: "/twiVn9oFXOVR0uoYgawyEBlnFu8.jpg",
  },
  modelCitizen: { poster: "/7SE0LBwgqiqZzkm9gKVbBAbcNQL.jpg", backdrop: "" },
} as const;

const poster = (path: string) => tmdbImage.poster(path, "w342");
const backdrop = (path: string) => tmdbImage.backdrop(path, "w780");

/* Two surface roles, no decorative shadow. Tint replaces nested borders. */
const panel = "rounded-lg border border-white/12 bg-card/30";
const inset = "rounded-lg bg-white/[0.04]";
const focus =
  "focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2";

function Art({
  path,
  alt,
  wide = false,
  className,
}: {
  path: string;
  alt: string;
  wide?: boolean;
  className?: string;
}) {
  return (
    <Image
      src={wide ? backdrop(path) : poster(path)}
      alt={alt}
      fill
      sizes={wide ? "(max-width: 768px) 90vw, 50vw" : "20vw"}
      className={cn("object-cover", className)}
    />
  );
}

function Section({
  title,
  note,
  children,
}: {
  title: string;
  note: string;
  children: ReactNode;
}) {
  return (
    <section className="relative flex min-h-dvh w-full flex-col border-b border-white/10">
      <div className="index-container flex min-h-dvh flex-col py-10">
        <div className="mb-8 shrink-0">
          <h2 className="text-2xl font-semibold tracking-tight text-white md:text-3xl">
            {title}
          </h2>
          <p className="mt-2 max-w-2xl text-xs text-white/70">{note}</p>
        </div>
        <div className="flex min-h-0 flex-1 items-start">{children}</div>
      </div>
    </section>
  );
}

function PrimaryAction({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-full bg-white px-4 py-2 text-sm font-semibold text-black transition-colors hover:bg-white/90",
        focus,
      )}
    >
      {children}
    </button>
  );
}

function SecondaryAction({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "inline-flex items-center justify-center gap-2 rounded-md border border-white/20 px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-white/10",
        focus,
      )}
    >
      {children}
    </button>
  );
}

function TextLink({
  children,
  onClick,
}: {
  children: ReactNode;
  onClick?: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "text-xs font-medium text-white/80 underline-offset-4 transition-colors hover:text-white hover:underline",
        focus,
      )}
    >
      {children}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* States                                                                     */
/* -------------------------------------------------------------------------- */

function StatesConcept() {
  return (
    <Section
      title="States"
      note="Skeletons match the final card geometry; toasts carry visible severity; empty and error share one layout with a recovery action."
    >
      <div className="grid w-full gap-8 lg:grid-cols-[1.1fr_0.9fr]">
        <div>
          <h3 className="text-sm font-semibold text-white">Loading</h3>
          <p className="mt-1 text-xs text-white/70">
            Four poster slots at the exact final size.
          </p>
          <div className="mt-3 grid grid-cols-4 gap-3">
            {[
              ART.breakingBad.poster,
              ART.severance.poster,
              ART.onePiece.poster,
              ART.titan.poster,
            ].map((path, i) => (
              <div key={i} className="mx-auto w-full min-w-0 max-w-[95px]">
                <div className="relative aspect-2/3 overflow-hidden rounded-lg border border-white/15 bg-white/[0.08]" />
                <div className="mt-2 h-2.5 w-3/4 rounded bg-white/[0.08]" />
                <div className="mt-1.5 h-2.5 w-1/2 rounded bg-white/[0.06]" />
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs text-white/70">
            Rows below keep their height while the personalized data loads.
          </p>
        </div>

        <div className="space-y-4">
          <div>
            <h3 className="text-sm font-semibold text-white">Feedback</h3>
            <div className="mt-3 divide-y divide-white/10">
              {[
                {
                  icon: CheckCircle2,
                  tone: "text-primary",
                  title: "Progress saved",
                  body: "Breaking Bad · S5 E9",
                },
                {
                  icon: AlertCircle,
                  tone: "text-destructive",
                  title: "Couldn't reach the source",
                  body: "Trying the next one…",
                },
                {
                  icon: Info,
                  tone: "text-primary",
                  title: "Subtitles turned off",
                  body: "This source has no captions",
                },
              ].map(({ icon: Icon, tone, title, body }) => (
                <div key={title} className="flex items-start gap-3 py-2.5">
                  <Icon
                    className={cn("mt-0.5 size-4 shrink-0", tone)}
                    aria-hidden
                  />
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-white">{title}</p>
                    <p className="text-xs text-white/70">{body}</p>
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div>
            <h3 className="text-sm font-semibold text-white">
              Empty &amp; error
            </h3>
            <div className={cn(inset, "mt-3 px-5 py-4 text-center")}>
              <Search className="mx-auto size-5 text-white/70" aria-hidden />
              <p className="mt-3 text-sm font-medium text-white">
                No titles found
              </p>
              <p className="mt-1 text-xs text-white/70">
                Nothing matched “breaking bad” with those filters.
              </p>
              <div className="mt-4 flex items-center justify-center gap-4">
                <PrimaryAction>Clear filters</PrimaryAction>
                <TextLink>Browse trending</TextLink>
              </div>
            </div>
          </div>
        </div>
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Playback                                                                   */
/* -------------------------------------------------------------------------- */

const SOURCES = [
  { name: "VidKing", state: "found", detail: "1080p · ready" },
  { name: "VidSrc", state: "checking", detail: "Checking…" },
  { name: "2Embed", state: "waiting", detail: "Queued" },
  { name: "Mirror", state: "failed", detail: "Timed out" },
] as const;

function PlayerConcept() {
  return (
    <Section
      title="Playback status"
      note="Per-source results replace the bare counter, and the error state states the problem and offers a next step."
    >
      <div className="grid w-full gap-5 lg:grid-cols-[1.35fr_1fr]">
        <div className="relative min-h-[260px] overflow-hidden rounded-lg border border-white/12 bg-black sm:aspect-video">
          <Art
            path={ART.breakingBad.backdrop}
            alt=""
            wide
            className="opacity-70"
          />
          <div className="absolute inset-0 bg-linear-to-r from-black/95 via-black/70 to-transparent" />
          <div className="absolute inset-0 flex flex-col justify-between p-5 sm:p-7">
            <div className="flex items-center justify-between">
              <p className="text-sm font-medium text-white">Checking sources</p>
              <span className="text-xs text-white/70 tabular-nums">
                2 of 4 checked
              </span>
            </div>
            <div className="max-w-md divide-y divide-white/10">
              {SOURCES.map((source) => (
                <div key={source.name} className="flex items-center gap-3 py-2">
                  <span className="grid size-5 shrink-0 place-items-center">
                    {source.state === "found" ? (
                      <Check className="size-4 text-primary" aria-hidden />
                    ) : source.state === "checking" ? (
                      <Loader2
                        className="size-4 animate-spin text-pink-400 motion-reduce:animate-none"
                        aria-hidden
                      />
                    ) : source.state === "failed" ? (
                      <X className="size-4 text-destructive" aria-hidden />
                    ) : (
                      <Clock className="size-4 text-white/70" aria-hidden />
                    )}
                  </span>
                  <span className="w-20 shrink-0 text-xs font-medium text-white">
                    {source.name}
                  </span>
                  <span className="text-xs text-white/70">{source.detail}</span>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-white/70 tabular-nums">
                12s elapsed · Proxy mode
              </p>
              <TextLink>Use an ad-supported iframe instead</TextLink>
            </div>
          </div>
        </div>

        <div className="flex flex-col justify-center">
          <div className="flex items-center gap-2 text-destructive">
            <AlertCircle className="size-5" aria-hidden />
            <h3 className="text-base font-semibold text-white">
              Couldn't start playback
            </h3>
          </div>
          <p className="mt-3 text-sm leading-relaxed text-white/70">
            The upstream source stopped responding after 3 retries. Your place
            in the episode is saved.
          </p>
          <div className="mt-5 flex flex-wrap items-center gap-3">
            <PrimaryAction>
              <RotateCcw className="size-4" aria-hidden /> Retry source
            </PrimaryAction>
            <SecondaryAction>
              Try next <ArrowRight className="size-4" aria-hidden />
            </SecondaryAction>
          </div>
          <div className="mt-4">
            <TextLink>Use iframe (may show ads)</TextLink>
          </div>
        </div>
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Hero                                                                       */
/* -------------------------------------------------------------------------- */

function HeroConcept() {
  return (
    <Section
      title="Home hero"
      note="One backdrop and one title scale at every rotation, a clear position indicator, and a row titled for what it actually contains."
    >
      <div className="flex w-full flex-col gap-4">
        <div className="relative min-h-[280px] w-full overflow-hidden rounded-lg border border-white/12 bg-black sm:aspect-[3.1/1] sm:min-h-0 sm:max-h-[42vh]">
          <Art
            path={ART.breakingBad.backdrop}
            alt=""
            wide
            className="opacity-90"
          />
          <div className="absolute inset-0 bg-linear-to-r from-black/90 via-black/55 to-transparent" />
          <div className="absolute inset-y-0 left-0 flex max-w-xl flex-col justify-end p-6 sm:p-10">
            <h3 className="text-4xl font-extrabold leading-tight tracking-normal text-white md:text-5xl">
              Breaking Bad
            </h3>
            <p className="mt-2 text-xs text-white/70 tabular-nums">
              2008 · Crime · Drama · 4 seasons
            </p>
            <p className="mt-4 hidden max-w-lg text-sm leading-relaxed text-white/70 sm:block">
              A chemistry teacher turns to making meth after a diagnosis. A
              quiet, precise descent into a life he never imagined.
            </p>
            <div className="mt-6 flex flex-wrap items-center gap-4">
              <PrimaryAction>
                <Play className="size-4 fill-current" aria-hidden /> Play S5 E9
              </PrimaryAction>
              <TextLink>More info</TextLink>
            </div>
          </div>
          <div className="absolute right-6 bottom-5">
            <span className="text-xs text-white/70 tabular-nums">01 / 05</span>
          </div>
        </div>
        <div>
          <div className="mb-3 flex items-baseline justify-between">
            <h4 className="text-base font-semibold text-white">
              Trending today
            </h4>
            <TextLink>View all</TextLink>
          </div>
          <div className="grid grid-cols-4 gap-3 sm:grid-cols-6">
            {[
              ART.breakingBad,
              ART.severance,
              ART.onePiece,
              ART.titan,
              ART.bear,
              ART.odyssey,
            ].map((item, i) => (
              <div
                key={i}
                className="relative mx-auto aspect-2/3 w-full max-w-[100px] overflow-hidden rounded-lg border border-white/12 bg-card/30"
              >
                <Art path={item.poster} alt="" />
                <span className="absolute bottom-1 left-1 rounded bg-black/70 px-1.5 py-0.5 text-[10px] font-medium text-white">
                  {
                    [
                      "Breaking Bad",
                      "Severance",
                      "One Piece",
                      "Attack on Titan",
                      "The Bear",
                      "The Odyssey",
                    ][i]
                  }
                </span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Library                                                                    */
/* -------------------------------------------------------------------------- */

const LIBRARY = [
  {
    art: ART.breakingBad,
    title: "Breaking Bad",
    season: 5,
    episode: 9,
    unwatched: 3,
    status: "Behind",
    next: "Next Friday",
  },
  {
    art: ART.severance,
    title: "Severance",
    season: 2,
    episode: 6,
    unwatched: 0,
    status: "Caught up",
    next: "New episode in 6 days",
  },
  {
    art: ART.onePiece,
    title: "One Piece",
    season: 21,
    episode: 4,
    unwatched: 12,
    status: "Behind",
    next: "New episode Sunday",
  },
];

function LibraryConcept() {
  const [tab, setTab] = useState("Continue Watching");
  const [selecting, setSelecting] = useState(false);
  const [episodes, setEpisodes] = useState<Record<string, number>>({
    "Breaking Bad": 9,
    Severance: 6,
    "One Piece": 4,
  });

  return (
    <Section
      title="My Library"
      note="One progress model across the three library views, an explicit caught-up state, and an inline episode stepper."
    >
      <div className="w-full">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/12 pb-3">
          <div role="tablist" aria-label="Library views" className="flex gap-1">
            {["Continue Watching", "Watchlist", "History"].map((item) => (
              <button
                key={item}
                type="button"
                role="tab"
                aria-selected={tab === item}
                onClick={() => setTab(item)}
                className={cn(
                  "rounded-md px-3 py-2 text-sm font-medium transition-colors",
                  focus,
                  tab === item
                    ? "bg-white text-black"
                    : "text-white/70 hover:bg-white/10 hover:text-white",
                )}
              >
                {item}
              </button>
            ))}
          </div>
          <div className="flex items-center gap-3">
            {selecting && (
              <span className="text-xs text-white/70 tabular-nums">
                1 selected
              </span>
            )}
            <TextLink onClick={() => setSelecting((value) => !value)}>
              {selecting ? "Done" : "Select"}
            </TextLink>
          </div>
        </div>

        <div className="mt-4 divide-y divide-white/10">
          {LIBRARY.map((item, i) => {
            const value = episodes[item.title];
            return (
              <div
                key={item.title}
                className="flex items-center gap-4 py-3.5 sm:gap-5"
              >
                {selecting && i === 0 && (
                  <span className="grid size-5 shrink-0 place-items-center rounded border border-white/30 bg-white/10">
                    <Check className="size-3.5 text-white" aria-hidden />
                  </span>
                )}
                <div className="relative size-12 shrink-0 overflow-hidden rounded-md border border-white/12 bg-card/30 sm:size-14">
                  <Art path={item.art.poster} alt="" />
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium text-white">
                      {item.title}
                    </p>
                    <span
                      className={cn(
                        "text-xs font-medium tabular-nums",
                        item.status === "Caught up"
                          ? "text-primary"
                          : "text-pink-400",
                      )}
                    >
                      {item.status}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-white/70 tabular-nums">
                    S{item.season} E{value} ·{" "}
                    {item.unwatched > 0
                      ? `${item.unwatched} unwatched`
                      : "all caught up"}{" "}
                    · {item.next}
                  </p>
                </div>
                <div className="flex shrink-0 items-center gap-1 rounded-md border border-white/15 bg-white/[0.04] p-1 tabular-nums">
                  <button
                    type="button"
                    aria-label={`Decrease episode for ${item.title}`}
                    onClick={() =>
                      setEpisodes((current) => ({
                        ...current,
                        [item.title]: Math.max(1, current[item.title] - 1),
                      }))
                    }
                    className={cn(
                      "grid size-7 place-items-center rounded text-white/70 hover:bg-white/10 hover:text-white",
                      focus,
                    )}
                  >
                    <Minus className="size-3.5" aria-hidden />
                  </button>
                  <span className="w-8 text-center text-xs font-medium text-white">
                    E{value}
                  </span>
                  <button
                    type="button"
                    aria-label={`Increase episode for ${item.title}`}
                    onClick={() =>
                      setEpisodes((current) => ({
                        ...current,
                        [item.title]: current[item.title] + 1,
                      }))
                    }
                    className={cn(
                      "grid size-7 place-items-center rounded text-white/70 hover:bg-white/10 hover:text-white",
                      focus,
                    )}
                  >
                    <Plus className="size-3.5" aria-hidden />
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        <div className="mt-6 flex items-center justify-between">
          <TextLink>Change status</TextLink>
          <TextLink>Remove from list</TextLink>
        </div>
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Search                                                                     */
/* -------------------------------------------------------------------------- */

const RESULTS = [
  { title: "Breaking Bad", art: ART.breakingBad.poster, meta: "2008 · 8.4" },
  { title: "The Odyssey", art: ART.odyssey.poster, meta: "2026 · 8.0" },
  { title: "Severance", art: ART.severance.poster, meta: "2022 · 8.7" },
  { title: "One Piece", art: ART.onePiece.poster, meta: "1999 · 8.6" },
  { title: "The Bear", art: ART.bear.poster, meta: "2022 · 8.5" },
  { title: "Model Citizen", art: ART.modelCitizen.poster, meta: "2026 · 6.9" },
];

function SearchConcept() {
  const [query, setQuery] = useState("breaking bad");
  const [filters, setFilters] = useState(["Crime", "Drama"]);
  return (
    <Section
      title="Search & browse"
      note="The matching count and active filters stay visible while scrolling, and the result grid stays dense on a phone."
    >
      <div className="w-full">
        <div className="flex items-center gap-3 rounded-[28px] border border-white/20 bg-white/[0.06] px-4 py-3 focus-within:border-[#5c0e58]">
          <Search className="size-5 shrink-0 text-white/70" aria-hidden />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            aria-label="Search titles"
            className="min-w-0 flex-1 bg-transparent text-sm text-white outline-none placeholder:text-white/70"
            placeholder="Search titles"
          />
          {query && (
            <button
              type="button"
              aria-label="Clear search"
              onClick={() => setQuery("")}
              className={cn("text-white/70 hover:text-white", focus)}
            >
              <X className="size-4" aria-hidden />
            </button>
          )}
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          {["All", "Movies", "TV", "People"].map((item, i) => (
            <button
              key={item}
              type="button"
              className={cn(
                "rounded-md px-3 py-1.5 text-xs font-medium transition-colors",
                focus,
                i === 0
                  ? "bg-white text-black"
                  : "border border-white/15 text-white/70 hover:text-white",
              )}
            >
              {item}
            </button>
          ))}
          <TextLink onClick={() => undefined}>
            <span className="inline-flex items-center gap-1">
              All filters <ChevronDown className="size-3" aria-hidden />
            </span>
          </TextLink>
        </div>

        <div className="mt-5 flex flex-wrap items-center gap-2 border-b border-white/10 pb-3">
          <p className="mr-2 text-xs text-white/70 tabular-nums">
            Matching “{query || "all titles"}” ·{" "}
            {filters.length === 0 ? 52 : 38} results
          </p>
          {filters.map((filter) => (
            <button
              key={filter}
              type="button"
              onClick={() =>
                setFilters((current) => current.filter((f) => f !== filter))
              }
              className={cn(
                "inline-flex items-center gap-1.5 rounded-full border border-primary/40 bg-primary/15 px-2.5 py-1 text-xs text-primary hover:bg-primary/25",
                focus,
              )}
            >
              {filter} <X className="size-3" aria-hidden />
            </button>
          ))}
          {filters.length > 0 && (
            <TextLink onClick={() => setFilters([])}>Clear</TextLink>
          )}
        </div>

        <div className="mt-5 grid grid-cols-3 gap-3 sm:grid-cols-6">
          {RESULTS.map((item) => (
            <div key={item.title} className="group min-w-0">
              <div className="relative aspect-2/3 overflow-hidden rounded-lg border border-white/12 bg-card/30 transition-colors group-hover:border-pink-400/50">
                <Art path={item.art} alt={item.title} />
              </div>
              <p className="mt-2 line-clamp-2 text-sm font-normal text-white">
                {item.title}
              </p>
              <p className="text-xs text-white/70 tabular-nums">{item.meta}</p>
            </div>
          ))}
        </div>
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

const SETTINGS_NAV = [
  { label: "Profile", icon: User },
  { label: "Security", icon: Shield },
  { label: "Integrations", icon: Link2 },
  { label: "Danger zone", icon: Trash2 },
];

function SettingsConcept() {
  const [active, setActive] = useState("Profile");
  const [dirty, setDirty] = useState(true);

  return (
    <Section
      title="Settings & sign-in"
      note="Sections swap real content, the destructive action lives in its own view, and sign-in uses one term and one field label."
    >
      <div className="grid w-full gap-8 lg:grid-cols-[190px_1fr]">
        <nav className="space-y-1">
          {SETTINGS_NAV.map(({ label, icon: Icon }) => (
            <button
              key={label}
              type="button"
              onClick={() => setActive(label)}
              aria-current={active === label ? "page" : undefined}
              className={cn(
                "flex w-full items-center gap-2.5 rounded-md px-3 py-2.5 text-left text-sm transition-colors",
                focus,
                active === label
                  ? "bg-white/10 font-medium text-white"
                  : "text-white/70 hover:bg-white/5 hover:text-white",
                label === "Danger zone" && "text-destructive",
              )}
            >
              <Icon className="size-4" aria-hidden /> {label}
            </button>
          ))}
        </nav>

        <div className={cn(panel, "min-h-[360px] p-6")}>
          {active === "Profile" && (
            <>
              <h3 className="text-base font-semibold text-white">Profile</h3>
              <p className="mt-1 text-xs text-white/70">
                Your public name and avatar.
              </p>
              <div className="mt-5 flex items-center gap-3">
                {[
                  ART.breakingBad.poster,
                  ART.severance.poster,
                  ART.bear.poster,
                  ART.onePiece.poster,
                ].map((path, i) => (
                  <button
                    key={i}
                    type="button"
                    aria-label={`Choose avatar ${i + 1}`}
                    aria-pressed={i === 0}
                    className={cn(
                      "relative size-12 overflow-hidden rounded-full border-2 transition-colors",
                      focus,
                      i === 0
                        ? "border-pink-400"
                        : "border-transparent hover:border-white/40",
                    )}
                  >
                    <Art path={path} alt="" />
                  </button>
                ))}
              </div>
              <label className="mt-5 block text-xs font-medium text-white/70">
                Display name
                <input
                  type="text"
                  defaultValue="dontlarp"
                  onChange={() => setDirty(true)}
                  className="mt-2 w-full rounded-md border border-white/20 bg-background/70 px-3 py-2.5 text-sm text-white outline-none transition-colors focus:border-pink-400/70 focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
                />
              </label>
            </>
          )}

          {active === "Security" && (
            <>
              <h3 className="text-base font-semibold text-white">Security</h3>
              <p className="mt-1 text-xs text-white/70">
                Passkeys keep sign-in quick without a password.
              </p>
              <div className="mt-5 flex items-center justify-between border-b border-white/10 pb-4">
                <div className="flex items-center gap-2 text-sm text-white">
                  <KeyRound className="size-4 text-white/70" aria-hidden />
                  Passkeys
                </div>
                <TextLink>Add a passkey</TextLink>
              </div>
              <div className="mt-5">
                <div className="flex items-center gap-2">
                  <Mail className="size-4 text-pink-400" aria-hidden />
                  <h4 className="text-sm font-semibold text-white">Sign in</h4>
                </div>
                <p className="mt-2 text-xs text-white/70">
                  We'll email you a one-time sign-in link. No password needed.
                </p>
                <input
                  type="email"
                  aria-label="Email"
                  placeholder="you@example.com"
                  className="mt-4 w-full rounded-md border border-white/20 bg-background/70 px-3 py-2.5 text-sm text-white outline-none transition-colors placeholder:text-white/70 focus:border-pink-400/70 focus-visible:ring-2 focus-visible:ring-pink-400/40"
                />
                <div className="mt-3">
                  <PrimaryAction>Send sign-in link</PrimaryAction>
                </div>
              </div>
            </>
          )}

          {active === "Integrations" && (
            <>
              <h3 className="text-base font-semibold text-white">
                Integrations
              </h3>
              <p className="mt-1 text-xs text-white/70">
                Sync your watchlist and anime progress.
              </p>
              <div className="mt-5 flex items-center justify-between border-b border-white/10 pb-4">
                <div>
                  <p className="text-sm font-medium text-white">MyAnimeList</p>
                  <p className="mt-1 text-xs text-white/70">Not connected</p>
                </div>
                <SecondaryAction>Connect</SecondaryAction>
              </div>
            </>
          )}

          {active === "Danger zone" && (
            <>
              <h3 className="text-base font-semibold text-destructive">
                Danger zone
              </h3>
              <p className="mt-1 text-xs text-white/70">
                Deleting your account removes your watchlist and progress.
              </p>
              <div className="mt-6">
                <SecondaryAction>Delete account</SecondaryAction>
              </div>
            </>
          )}

          {active !== "Danger zone" && (
            <div className="mt-6 flex flex-wrap items-center gap-3 border-t border-white/12 pt-4">
              {dirty && (
                <span className="mr-auto text-xs font-medium text-pink-300">
                  Unsaved changes
                </span>
              )}
              <SecondaryAction onClick={() => setDirty(false)}>
                Discard
              </SecondaryAction>
              <PrimaryAction onClick={() => setDirty(false)}>
                Save profile
              </PrimaryAction>
            </div>
          )}
        </div>
      </div>
    </Section>
  );
}

/* -------------------------------------------------------------------------- */

export function PlaygroundConcepts() {
  return (
    <div className="w-full">
      <StatesConcept />
      <PlayerConcept />
      <HeroConcept />
      <LibraryConcept />
      <SearchConcept />
      <SettingsConcept />
    </div>
  );
}
