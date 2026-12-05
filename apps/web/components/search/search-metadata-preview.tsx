"use client";

import { CardMeta } from "@/components/cards/card-meta";
import { MediaLogo } from "@/components/media/media-display";
import { SmartGenreBadgeGroup } from "@/components/media/controls/genre-badge";
import { Button } from "@/components/ui/button";
import type { PersonSearchResult } from "@/hooks/use-people-search";
import { useLocalTvWatchCoords } from "@/hooks/use-local-tv-watch-coords";
import { useMovieWatchButtonLabel } from "@/hooks/use-movie-watch-button-label";
import {
  getBackdropPath,
  getDisplayTitle,
  getGenreIds,
  getHref,
  getPosterPath,
  isAnimeSearchCard,
} from "@/lib/cards/selectors";
import type { CanonicalMediaCard } from "@/lib/domain/typings";
import { requestDetailPlay } from "@/lib/playback/detail-autoplay-href";
import type { DetailPlayIntent } from "@/lib/playback/prepare-detail-playback";
import { usePrepareDetailPlayback } from "@/hooks/use-prepare-detail-playback";
import { cn } from "@/lib/utils";
import { tmdbImage } from "@/tmdb/utils";
import { AnimatePresence, motion } from "framer-motion";
import { ArrowRight, Play, Sparkles, Star } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { PersonSearchAvatar } from "./person-collage";
import { useQuery } from "@tanstack/react-query";
import type { PersonDetails } from "@/tmdb/models";
import { useInView } from "react-intersection-observer";
import styles from "./search-gallery.module.css";
import { HighlightedText } from "./highlighted-text";
import { SearchPosterThumb } from "./search-poster-thumb";

type SearchMetadataPreviewProps = {
  mediaItem?: CanonicalMediaCard | null;
  person?: PersonSearchResult | null;
  query?: string;
  onNavigate?: () => void;
  layout?: "panel" | "banner" | "embedded";
  className?: string;
};

const panelMotion = {
  initial: { opacity: 0, y: 8 },
  animate: { opacity: 1, y: 0 },
  exit: { opacity: 0, y: -6 },
  transition: { duration: 0.22, ease: [0.22, 1, 0.36, 1] as const },
};

export function SearchMetadataPreview({
  mediaItem,
  person,
  query,
  onNavigate,
  layout = "panel",
  className,
}: SearchMetadataPreviewProps) {
  const isBanner = layout === "banner";
  const hasMedia = Boolean(mediaItem);
  const hasPerson = Boolean(person);

  const router = useRouter();
  const contentId = mediaItem?.id ?? 0;
  const mediaType: "tv" | "movie" =
    mediaItem && (mediaItem.media_type === "tv" || isAnimeSearchCard(mediaItem))
      ? "tv"
      : "movie";
  const movieLabel = useMovieWatchButtonLabel(contentId, mediaType);
  const localTvCoords = useLocalTvWatchCoords(
    mediaType === "tv" ? contentId : 0,
  );
  const watchLabel =
    mediaType === "tv" ? (localTvCoords ? "Resume" : "Play") : movieLabel;
  const { prepare, playIntentHandlers } = usePrepareDetailPlayback();

  if (!hasMedia && !hasPerson) {
    return (
      <div
        className={cn(
          "relative flex flex-col items-center justify-center overflow-hidden border border-white/8 bg-[#0a0a0c] text-center",
          isBanner
            ? "min-h-[120px] rounded-md p-5"
            : "min-h-[200px] rounded-md p-6",
          className,
        )}
        data-testid="search-metadata-empty"
      >
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_at_top,rgba(255,255,255,0.06),transparent_55%)]"
        />
        <Sparkles
          className="mb-2 size-4 text-muted-foreground/70"
          aria-hidden
        />
        <p className="text-sm font-medium text-foreground/90">
          Select a result to preview
        </p>
        <p className="mt-1 max-w-[24ch] text-xs text-muted-foreground">
          Tap a title on mobile or use arrow keys on desktop
        </p>
      </div>
    );
  }

  if (hasPerson && person) {
    return (
      <PersonMetadataPreview
        person={person}
        query={query}
        onNavigate={onNavigate}
        layout={layout}
        className={className}
      />
    );
  }

  if (!mediaItem) {
    return null;
  }

  const title = getDisplayTitle(mediaItem);
  const href = getHref(mediaItem);
  const isAnime = isAnimeSearchCard(mediaItem);
  const backdropPath = getBackdropPath(mediaItem);
  const backdropUrl = backdropPath
    ? tmdbImage.backdrop(backdropPath, "w1280")
    : undefined;
  const genreIds = getGenreIds(mediaItem);
  const playIntent: DetailPlayIntent = {
    href,
    mediaType,
    contentId,
    localCoords: mediaType === "tv" ? localTvCoords : null,
  };
  const posterPath = getPosterPath(mediaItem);
  const artworkUrl =
    !isBanner && posterPath
      ? tmdbImage.poster(posterPath, "w500")
      : backdropUrl;

  return (
    <AnimatePresence mode="wait">
      <motion.div
        key={`${mediaItem.media_type}-${mediaItem.id}`}
        {...panelMotion}
        className={cn(
          "relative isolate flex flex-col overflow-hidden rounded-2xl bg-[#0b0a0f] shadow-2xl shadow-black/30",
          className,
        )}
        data-testid="search-metadata-preview"
      >
        <div
          className={cn("absolute inset-0 -z-10", !isBanner && "right-auto")}
          style={isBanner ? undefined : { width: "36%", right: "auto" }}
        >
          {artworkUrl ? (
            <Image
              src={artworkUrl}
              alt=""
              fill
              priority
              sizes="(max-width: 1023px) 100vw, 660px"
              className="object-cover"
            />
          ) : (
            <div className="absolute inset-0 bg-muted/30" />
          )}
          <div
            className={cn(
              "absolute inset-0",
              isBanner
                ? "bg-linear-to-t from-[#0b0a0f] via-[#0b0a0f]/75 to-transparent"
                : "bg-linear-to-r from-transparent via-transparent to-[#0b0a0f]",
            )}
          />
        </div>

        <div
          className={cn(
            "relative z-10 flex flex-col justify-end",
            isBanner ? "min-h-[140px] px-4 pb-4 pt-4" : "p-6 pl-7",
          )}
          style={isBanner ? undefined : { marginLeft: "32%", minHeight: 300 }}
        >
          <div
            className={cn(
              "flex gap-3.5",
              isBanner ? "items-end" : "items-start",
            )}
          >
            <div className="min-w-0 flex-1">
              {mediaItem.logo ? (
                <MediaLogo
                  logo={mediaItem.logo}
                  title={title}
                  align="left"
                  className="max-w-full"
                  fallbackClassName={cn(
                    "line-clamp-2 font-semibold tracking-tight text-foreground",
                    isBanner ? "text-xl" : "text-3xl",
                  )}
                />
              ) : (
                <h3
                  className={cn(
                    "line-clamp-2 font-semibold tracking-tight text-foreground text-balance",
                    isBanner ? "text-lg" : "text-2xl xl:text-3xl",
                  )}
                >
                  {title}
                </h3>
              )}

              <div className="mt-1.5">
                <CardMeta
                  item={mediaItem}
                  showType
                  showRuntime={!isBanner}
                  showGenres={false}
                  maxGenres={0}
                  variant="compact"
                />
              </div>
            </div>
          </div>

          {!isBanner && genreIds.length > 0 ? (
            <div className="mt-3">
              <SmartGenreBadgeGroup
                genreIds={genreIds}
                mediaType={
                  isAnime || mediaItem.media_type !== "movie" ? "tv" : "movie"
                }
                maxVisible={4}
              />
            </div>
          ) : null}

          {mediaItem.overview && !isBanner ? (
            <p
              className={cn(
                "mt-4 max-w-[55ch] text-sm leading-relaxed text-white/75 text-pretty",
                isBanner ? "line-clamp-2" : "line-clamp-3",
              )}
            >
              {mediaItem.overview}
            </p>
          ) : null}

          <div className={cn("flex flex-wrap gap-2 pt-4", isBanner && "pt-2")}>
            <Button
              type="button"
              size="sm"
              className="h-9 rounded-full px-5 text-sm"
              {...playIntentHandlers(playIntent)}
              onClick={() => {
                prepare(playIntent, true);
                requestDetailPlay(router, href, {
                  mediaType,
                  localCoords: mediaType === "tv" ? localTvCoords : null,
                });
                onNavigate?.();
              }}
            >
              <Play className="mr-2 size-3.5" aria-hidden />
              {watchLabel}
            </Button>
            <Button
              asChild
              size="sm"
              variant="outline"
              className="h-9 rounded-lg px-5 text-sm"
            >
              <Link href={href} onClick={onNavigate} prefetch={true}>
                View
                <ArrowRight className="ml-2 size-3.5" aria-hidden />
              </Link>
            </Button>
          </div>
        </div>
      </motion.div>
    </AnimatePresence>
  );
}

const LONG_BIOGRAPHY_THRESHOLD = 320;

function formatPersonLifespan(
  birthday?: string | null,
  deathday?: string | null,
): string | null {
  if (!birthday) return null;
  const birth = new Date(`${birthday}T00:00:00`);
  if (Number.isNaN(birth.getTime())) return null;

  const end = deathday ? new Date(`${deathday}T00:00:00`) : new Date();
  if (Number.isNaN(end.getTime())) return null;

  let age = end.getFullYear() - birth.getFullYear();
  const beforeBirthday =
    end.getMonth() < birth.getMonth() ||
    (end.getMonth() === birth.getMonth() && end.getDate() < birth.getDate());
  if (beforeBirthday) age -= 1;
  if (age < 0) return null;

  if (deathday) {
    return `${birth.getFullYear()} – ${deathday.slice(0, 4)} (${age})`;
  }

  const formatted = birth.toLocaleDateString("en-US", {
    month: "long",
    day: "numeric",
    year: "numeric",
  });
  return `${formatted} · ${age}`;
}

function PersonMetadataPreview({
  person,
  query = "",
  onNavigate,
  layout,
  className,
}: {
  person: PersonSearchResult;
  query?: string;
  onNavigate?: () => void;
  layout: "panel" | "banner" | "embedded";
  className?: string;
}) {
  const embedded = layout === "embedded";
  const [bioExpanded, setBioExpanded] = useState(false);
  const { ref: detailsRef, inView: detailsInView } = useInView({
    triggerOnce: true,
    rootMargin: "280px",
    skip: !embedded,
  });
  const detailsEnabled = !embedded || detailsInView;
  const {
    data: details,
    isPending,
    isFetching,
    isError,
  } = useQuery({
    queryKey: ["search-person-preview", person.id],
    queryFn: async ({ signal }): Promise<PersonDetails> => {
      const response = await fetch(
        `/api/tmdb/proxy?requestID=personData&id=${person.id}`,
        { signal },
      );
      if (!response.ok) throw new Error("Unable to load profile");
      return response.json();
    },
    enabled: detailsEnabled,
    staleTime: 5 * 60 * 1000,
    retry: 1,
  });
  const credits = [...(person.known_for ?? [])].sort(
    (a, b) => (b.popularity ?? 0) - (a.popularity ?? 0),
  );
  const featured = credits.find((credit) => credit.backdrop_path);
  const lifespan = formatPersonLifespan(details?.birthday, details?.deathday);
  const biography = details?.biography?.trim() || null;
  const hasLongBiography = Boolean(
    biography && biography.length > LONG_BIOGRAPHY_THRESHOLD,
  );
  const showDetails = detailsEnabled || Boolean(biography);
  const waitingForDetails =
    showDetails && !biography && !isError && (isPending || isFetching);
  const visibleCredits = credits.slice(0, embedded ? 3 : 4);

  return (
    <div
      ref={detailsRef}
      className={cn(
        styles.personPreview,
        embedded && styles.personPreviewEmbedded,
        className,
      )}
      data-testid="search-metadata-preview-person"
      data-person-id={person.id}
    >
      <div className={styles.personBackdropLayer} aria-hidden>
        {featured?.backdrop_path ? (
          <Image
            src={tmdbImage.backdrop(featured.backdrop_path, "w1280")}
            alt=""
            fill
            sizes={
              embedded
                ? "(max-width: 860px) 100vw, 560px"
                : "(max-width: 768px) 92vw, 760px"
            }
            className={styles.personBackdrop}
          />
        ) : null}
      </div>
      <div className={styles.personShade} aria-hidden />
      <div className={styles.personContent}>
        <div className={styles.personHeading}>
          <div className={styles.personPortrait}>
            <PersonSearchAvatar
              profilePath={person.profile_path}
              name={person.name}
            />
          </div>
          <div className="min-w-0">
            <h3 className={styles.personName}>
              <HighlightedText text={person.name} query={query} />
            </h3>
            <p className={styles.personDepartment}>
              {details?.known_for_department || person.known_for_department}
            </p>
            {lifespan || details?.place_of_birth ? (
              <dl className={styles.personFacts}>
                {lifespan ? (
                  <div>
                    <dt>Born</dt>
                    <dd>{lifespan}</dd>
                  </div>
                ) : null}
                {details?.place_of_birth ? (
                  <div>
                    <dt>From</dt>
                    <dd>{details.place_of_birth}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}
          </div>
        </div>
        {showDetails ? (
          biography ? (
            <>
              <p
                className={cn(
                  styles.personBiography,
                  bioExpanded && styles.personBiographyExpanded,
                )}
              >
                {biography}
              </p>
              {hasLongBiography && !embedded ? (
                <button
                  type="button"
                  onClick={() => setBioExpanded((expanded) => !expanded)}
                  className={styles.personBioToggle}
                >
                  {bioExpanded ? "Show less" : "Read full bio"}
                </button>
              ) : null}
            </>
          ) : waitingForDetails ? (
            <p className={styles.personStatus} role="status">
              Loading biography…
            </p>
          ) : (
            <p className={styles.personStatus}>
              {isError
                ? "Profile details couldn’t load. You can still explore their work below."
                : "No biography available yet. Explore their work below."}
            </p>
          )
        ) : null}
        {credits.length ? (
          <section className={styles.personWorks} aria-label="Known for">
            <h4>Known for</h4>
            <div
              className={styles.personCredits}
              data-count={visibleCredits.length === 2 ? 2 : undefined}
            >
              {visibleCredits.map((credit) => {
                const title = credit.title || credit.name || "Untitled";
                const year = (
                  credit.release_date || credit.first_air_date
                )?.slice(0, 4);
                const rating = credit.vote_average
                  ? credit.vote_average.toFixed(1)
                  : null;
                return (
                  <Link
                    key={`${credit.media_type}-${credit.id}`}
                    href={`/${credit.media_type === "tv" ? "tvshows" : "movies"}/${credit.id}`}
                    onClick={onNavigate}
                    className={styles.personCredit}
                  >
                    <div className={styles.personCreditImage}>
                      {credit.backdrop_path ? (
                        <Image
                          src={tmdbImage.backdrop(credit.backdrop_path, "w300")}
                          alt=""
                          fill
                          sizes="(max-width: 540px) 28vw, 220px"
                          className="object-cover"
                        />
                      ) : (
                        <SearchPosterThumb
                          posterPath={credit.poster_path}
                          alt=""
                          className="size-full"
                          sizes="220px"
                        />
                      )}
                    </div>
                    <p>{title}</p>
                    <span>
                      {rating ? (
                        <span className={styles.personCreditRating}>
                          <Star
                            className={styles.personCreditStar}
                            aria-hidden
                          />
                          {rating}
                        </span>
                      ) : null}
                      {year ? <span>{year}</span> : null}
                    </span>
                  </Link>
                );
              })}
            </div>
          </section>
        ) : null}
        <div className={styles.personFooter}>
          <Button asChild size="sm" className="h-9 rounded-md px-5">
            <Link href={`/person/${person.id}`} onClick={onNavigate}>
              View profile <ArrowRight className="ml-2 size-3.5" aria-hidden />
            </Link>
          </Button>
          {featured ? (
            <p>Backdrop from {featured.title || featured.name}</p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
