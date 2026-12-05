"use client";

import { MediaViewTransition } from "@/components/view-transitions/media-view-transition";
import { getPersonViewTransitionName } from "@/hooks/use-media-view-transition-name";
import { cn } from "@/lib/utils";
import { User } from "lucide-react";
import Image from "next/image";

type PersonProfileImageProps = {
  personId: number;
  name: string;
  profilePath?: string | null;
  imageSrc?: string;
  monochrome?: boolean;
};

/** Person hero headshot target for cast → person shared morphs. */
export function PersonProfileImage({
  personId,
  name,
  profilePath,
  imageSrc,
  monochrome = false,
}: PersonProfileImageProps) {
  const transitionName = getPersonViewTransitionName(`/person/${personId}`);

  if (!profilePath || !imageSrc) {
    return (
      <MediaViewTransition
        name={transitionName}
        className="w-full aspect-2/3 flex items-center justify-center bg-muted"
      >
        <User size={120} className="text-muted-foreground" />
      </MediaViewTransition>
    );
  }

  return (
    <MediaViewTransition name={transitionName} className="block size-full">
      <Image
        src={imageSrc}
        alt={name || "Person"}
        width={500}
        height={750}
        priority
        className={cn("h-auto w-full", monochrome && "grayscale")}
      />
    </MediaViewTransition>
  );
}
