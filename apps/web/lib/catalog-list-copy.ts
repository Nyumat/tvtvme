import { match } from "ts-pattern";

import { pages } from "@/config/pages";
import type { MovieCatalogView, TvCatalogView } from "@/lib/catalog-query";

export const getMovieCatalogListCopy = (
  view: MovieCatalogView,
): { title: string; description?: string } =>
  match(view)
    .with("discover", () => ({
      title: pages.movie.discover.title,
    }))
    .with("popular", () => ({
      title: pages.movie.popular.title,
    }))
    .with("now_playing", () => ({
      title: pages.movie.nowPlaying.title,
    }))
    .with("top_rated", () => ({
      title: pages.movie.topRated.title,
    }))
    .with("trending", () => ({
      title: pages.trending.movie.title,
    }))
    .exhaustive();

export const getTvCatalogListCopy = (
  view: TvCatalogView,
): { title: string; description?: string } =>
  match(view)
    .with("discover", () => ({
      title: pages.tv.discover.title,
    }))
    .with("popular", () => ({
      title: pages.tv.popular.title,
    }))
    .with("on_the_air", () => ({
      title: pages.tv.onTheAir.title,
    }))
    .with("airing_today", () => ({
      title: pages.tv.airingToday.title,
    }))
    .with("top_rated", () => ({
      title: pages.tv.topRated.title,
    }))
    .with("trending", () => ({
      title: pages.trending.tv.title,
    }))
    .exhaustive();
