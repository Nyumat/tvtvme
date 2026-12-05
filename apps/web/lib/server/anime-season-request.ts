import "server-only";

import {
  getAnimeSeasonContext,
  type AnimeSeasonContext,
} from "@/lib/anime-season";
import { connection } from "next/server";
import { cache } from "react";

/** Request-scoped season context — must run after a dynamic boundary. */
export const getRequestAnimeSeasonContext = cache(
  async (): Promise<AnimeSeasonContext> => {
    await connection();
    return getAnimeSeasonContext(new Date());
  },
);
