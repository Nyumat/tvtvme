"use client";

import type { PersonSearchResult } from "@/hooks/use-people-search";
import { tmdbImage } from "@/tmdb/utils";
import { User } from "lucide-react";
import Image from "next/image";
import Link from "next/link";
import { HighlightedText } from "./highlighted-text";
import styles from "./search-gallery.module.css";

type SearchPersonPosterProps = {
  person: PersonSearchResult;
  query?: string;
  onNavigate?: () => void;
};

export function SearchPersonPoster({
  person,
  query = "",
  onNavigate,
}: SearchPersonPosterProps) {
  const topCredit = person.known_for?.find(
    (credit) => credit.title || credit.name,
  );
  const creditTitle = topCredit?.title || topCredit?.name;
  const meta = [person.known_for_department, creditTitle]
    .filter(Boolean)
    .join(" · ");

  return (
    <article
      className={styles.tile}
      data-testid={`search-person-poster-${person.id}`}
    >
      <Link
        href={`/person/${person.id}`}
        prefetch
        onClick={onNavigate}
        className={styles.personPoster}
      >
        <div className={styles.personPosterFrame}>
          {person.profile_path ? (
            <Image
              src={tmdbImage.profile(person.profile_path, "h632")}
              alt=""
              fill
              sizes="(max-width: 540px) 46vw, (max-width: 800px) 22vw, 16vw"
              className={styles.personPosterImage}
            />
          ) : (
            <span className={styles.personPosterFallback}>
              <User aria-hidden />
            </span>
          )}
        </div>
        <p className={styles.personPosterName}>
          <HighlightedText text={person.name} query={query} />
        </p>
        {meta ? <p className={styles.personPosterMeta}>{meta}</p> : null}
      </Link>
    </article>
  );
}
