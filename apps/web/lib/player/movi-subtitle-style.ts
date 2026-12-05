import type { MoviPlayerElement } from "@/lib/player/player-element";

/** Netflix-like scrape defaults: white text, no backdrop box, soft shadow. */
export const applyMoviNetflixSubtitleAttributes = (
  el: MoviPlayerElement,
): void => {
  el.setAttribute("subtitlecolor", "#FFFFFF");
  el.setAttribute("subtitlebg", "0");
  el.setAttribute("subtitleedge", "shadow");
};
