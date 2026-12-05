"use client";

import { MediaCard, MediaPoster } from "@/components/media/media-display";
import { CastPersonLink } from "@/components/person/cast-person-link";
import { useHoverSound } from "@/components/providers/hover-sound-provider";
import { hasProfilePath } from "@/lib/media-poster-path";
import { isDeceasedAsOfToday } from "@/lib/utils";
import type { CanonicalPersonCard } from "@/lib/domain/typings";

export function PersonCardPresenter({
  id,
  name,
  title,
  profile_path,
  known_for_department,
  deathday,
  href,
}: CanonicalPersonCard) {
  const displayName = name || title;
  const monochrome = isDeceasedAsOfToday(deathday);
  const playHoverSound = useHoverSound();
  const linkHref = href || `/person/${id}`;

  if (!hasProfilePath({ profile_path })) {
    return null;
  }

  return (
    <CastPersonLink
      href={linkHref}
      key={id}
      className="w-full"
      prefetch={true}
      onPointerEnter={() => playHoverSound?.()}
    >
      <MediaCard.Root>
        <MediaPoster
          image={profile_path ?? undefined}
          alt={displayName}
          monochrome={monochrome}
        />
        <MediaCard.Content>
          <MediaCard.Title className="mt-2">{displayName}</MediaCard.Title>

          {known_for_department && (
            <MediaCard.Excerpt>
              Known for {known_for_department}
            </MediaCard.Excerpt>
          )}
        </MediaCard.Content>
      </MediaCard.Root>
    </CastPersonLink>
  );
}
