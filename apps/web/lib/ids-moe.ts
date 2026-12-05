import { fetchJsonEffect, runEffectOrNull } from "@/lib/effect";

const IDS_MOE_BASE_URL = "https://api.ids.moe";
const IDS_MOE_TIMEOUT_MS = 4_000;

export type IdsMoeMapping = {
  title: string;
  anilist: number | null;
  myanimelist: number | null;
  imdb: string | null;
  themoviedb: number | null;
  themoviedb_type?: "movie" | "tv" | null;
  themoviedb_season?: number | null;
  trakt: number | null;
  trakt_type?: "movies" | "shows" | null;
  trakt_season?: number | null;
};

const getIdsMoeApiKey = () => process.env.ID_MOE_API_KEY?.trim();

export const fetchIdsMoeMappingByAniListId = async (
  anilistId: number,
): Promise<IdsMoeMapping | null> => {
  const apiKey = getIdsMoeApiKey();
  if (!apiKey) return null;

  const url = new URL(`/ids/${anilistId}`, IDS_MOE_BASE_URL);
  url.searchParams.set("platform", "anilist");

  return runEffectOrNull(
    fetchJsonEffect<IdsMoeMapping>({
      service: "ids-moe",
      input: url,
      timeoutMs: IDS_MOE_TIMEOUT_MS,
      init: {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          accept: "application/json",
        },
        next: { revalidate: 60 * 60 * 24 },
      },
    }),
  );
};
