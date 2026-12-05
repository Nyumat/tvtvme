"use client";

import type { PersonSearchResult } from "@/hooks/use-people-search";
import {
  partitionSettledPeople,
  type PeopleSlot,
} from "@/lib/search/commit-people";
import { nextPeoplePageGate } from "@/lib/search/people-page-gate";
import {
  personBiographyFillsCard,
  personHasRichCard,
} from "@/lib/search/person-rich-card";
import type { PersonDetails } from "@/tmdb/models";
import { useQueries } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { useInView } from "react-intersection-observer";
import { SearchMetadataPreview } from "./search-metadata-preview";
import { SearchPersonPoster } from "./search-person-poster";
import styles from "./search-gallery.module.css";

type SearchPeopleBoardProps = {
  people: PersonSearchResult[];
  query: string;
  hasMore: boolean;
  isLoading: boolean;
  onLoadMore?: () => void;
  onNavigate?: () => void;
};

async function fetchPersonDetails(id: number, signal: AbortSignal) {
  const response = await fetch(
    `/api/tmdb/proxy?requestID=personData&id=${id}`,
    { signal },
  );
  if (!response.ok) throw new Error("Unable to load profile");
  return (await response.json()) as PersonDetails;
}

export function SearchPeopleBoard({
  people,
  query,
  hasMore,
  isLoading,
  onLoadMore,
  onNavigate,
}: SearchPeopleBoardProps) {
  const candidates = people.filter(personHasRichCard);
  const details = useQueries({
    queries: candidates.map((person) => ({
      queryKey: ["search-person-preview", person.id],
      queryFn: ({ signal }: { signal: AbortSignal }) =>
        fetchPersonDetails(person.id, signal),
      staleTime: 5 * 60 * 1000,
      retry: 1,
    })),
  });
  const detailById = new Map(
    candidates.map((person, index) => [person.id, details[index]]),
  );
  const slotFor = (person: PersonSearchResult): PeopleSlot => {
    if (!personHasRichCard(person)) return "poster";
    const result = detailById.get(person.id);
    if (!result || result.isPending) return "pending";
    if (result.isSuccess && personBiographyFillsCard(result.data?.biography)) {
      return "card";
    }
    return "poster";
  };
  const placementKey = people
    .map((person) => `${person.id}:${slotFor(person)}`)
    .join(",");
  const sealedCountRef = useRef(0);
  const [blocks, setBlocks] = useState<
    Array<{
      id: number;
      cards: PersonSearchResult[];
      posters: PersonSearchResult[];
    }>
  >([]);

  useEffect(() => {
    if (isLoading) return;
    const start = sealedCountRef.current;
    if (people.length <= start) return;
    const tail = people.slice(start);
    const first = tail[0];
    const settled = partitionSettledPeople(tail, slotFor);
    if (!first || !settled) return;
    sealedCountRef.current = people.length;
    setBlocks((current) => [...current, { id: first.id, ...settled }]);
  }, [isLoading, people, placementKey]);

  const cards = blocks.flatMap((block) => block.cards);
  const posters = blocks.flatMap((block) => block.posters);
  const shown = cards.length + posters.length;
  const held = isLoading || shown < people.length;
  const { ref: sentinelRef, inView } = useInView({
    threshold: 0,
    rootMargin: "0px",
  });
  const armedRef = useRef(false);
  const loadMoreRef = useRef(onLoadMore);
  loadMoreRef.current = onLoadMore;

  useEffect(() => {
    const decision = nextPeoplePageGate(
      inView,
      isLoading,
      hasMore,
      armedRef.current,
      held,
    );
    armedRef.current = decision.armed;
    if (decision.load) loadMoreRef.current?.();
  }, [hasMore, held, inView, isLoading]);

  return (
    <>
      {cards.length > 0 ? (
        <div
          className={styles.personCardGrid}
          data-testid="search-people-cards-grid"
        >
          {cards.map((person) => (
            <SearchMetadataPreview
              key={`person-card-${person.id}`}
              person={person}
              query={query}
              onNavigate={onNavigate}
              layout="embedded"
            />
          ))}
        </div>
      ) : null}
      {posters.length > 0 ? (
        <div className={styles.gallery} data-testid="search-people-posters">
          {posters.map((person) => (
            <SearchPersonPoster
              key={`person-poster-${person.id}`}
              person={person}
              query={query}
              onNavigate={onNavigate}
            />
          ))}
        </div>
      ) : null}
      {held ? (
        <p
          className="py-3 text-left text-sm text-[#ded2e5]"
          role="status"
          data-testid="search-people-classifying"
        >
          {blocks.length === 0 ? "Loading people..." : "Loading more people..."}
        </p>
      ) : null}
      {hasMore ? <div ref={sentinelRef} className="h-1" aria-hidden /> : null}
      {isLoading && !held ? (
        <p className="py-1 text-left text-xs text-[#ded2e5]" role="status">
          Loading more people...
        </p>
      ) : null}
    </>
  );
}
