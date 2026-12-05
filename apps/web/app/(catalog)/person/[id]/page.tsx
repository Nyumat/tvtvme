import { JsonLdScript } from "@/components/seo/json-ld-script";
import { buildPersonStructuredData } from "@/lib/seo/structured-data";
import {
  buildNotFoundMetadata,
  buildPageMetadata,
  truncateDescription,
} from "@/lib/seo/metadata";
import {
  buildItemsWithCategories,
  fetchPersonFilmography,
  getPersonDetails,
} from "@/lib/server/actions";
import { isDeceasedAsOfToday } from "@/lib/utils";
import { ContentContainer } from "@/components/layout/content-container";
import { PageContainer } from "@/components/layout/page-container";
import { StableBackground } from "@/components/layout/stable-background";
import { BiographyReadMore } from "@/components/person/person-client";
import { PersonProfileImage } from "@/components/person/person-profile-image";
import { MediaItem } from "@/lib/domain/typings";
import { Calendar, MapPin, User } from "lucide-react";
import { Metadata } from "next";
import { tmdbImage } from "@/tmdb/utils";
import { notFound } from "next/navigation";
import { applyCatalogHourCacheLife } from "@/lib/server/route-cache-life";
import { PersonFilmography } from "./client-filmography";

interface PersonPageProps {
  params: Promise<{
    id: string;
  }>;
}

async function getPagePersonDetails(personId: number) {
  "use cache";
  applyCatalogHourCacheLife();
  return getPersonDetails(personId);
}

export async function generateMetadata(
  props: PersonPageProps,
): Promise<Metadata> {
  const params = await props.params;
  const personId = Number.parseInt(params.id, 10);

  if (Number.isNaN(personId)) {
    return buildNotFoundMetadata("Person Not Found");
  }

  try {
    const person = await getPagePersonDetails(personId);

    if (!person) {
      return buildNotFoundMetadata("Person Not Found");
    }

    const description = person.biography
      ? truncateDescription(person.biography)
      : `Explore movies and TV shows featuring ${person.name} on tvtvme.`;

    return buildPageMetadata({
      title: `${person.name} - Filmography`,
      description,
      path: `/person/${personId}`,
      ogType: "profile",
      imageAlt: `${person.name} on tvtvme`,
      includeDefaultImage: false,
      noIndex: true,
    });
  } catch {
    return buildNotFoundMetadata("Person Not Found");
  }
}

export default async function PersonPage(props: PersonPageProps) {
  "use cache";
  applyCatalogHourCacheLife();

  const params = await props.params;
  const personId = Number.parseInt(params.id, 10);

  if (Number.isNaN(personId)) {
    notFound();
  }

  const [person, initialFilmographyResponse] = await Promise.all([
    getPagePersonDetails(personId),
    fetchPersonFilmography(personId, 1),
  ]);

  if (!person) {
    notFound();
  }

  const { deathday } = person;
  let initialFilmography: MediaItem[] = [];

  if (initialFilmographyResponse?.results) {
    const validResults = initialFilmographyResponse.results.filter(
      (
        item,
      ): item is {
        id: number;
        genre_ids?: number[];
        poster_path?: string | null;
      } =>
        typeof item === "object" &&
        item !== null &&
        "id" in item &&
        typeof (item as { id: unknown }).id === "number" &&
        Boolean((item as { poster_path?: string | null }).poster_path),
    );

    if (validResults.length > 0) {
      initialFilmography = await buildItemsWithCategories(
        validResults,
        "multi",
      );
    }
  }

  return (
    <PageContainer className="pb-4 mb-4">
      <JsonLdScript data={buildPersonStructuredData(person, personId)} />
      <div className="relative min-h-screen">
        <StableBackground />
        <div className="relative z-10">
          <ContentContainer
            className="mx-auto px-4 mt-5 relative z-10 max-w-7xl"
            topSpacing={false}
          >
            <div
              id="section-bio"
              className="scroll-mt-24 grid grid-cols-1 lg:grid-cols-3 gap-5 mb-6"
            >
              <div className="lg:col-span-1 flex justify-center lg:justify-start">
                <div className="rounded-lg overflow-hidden shadow-xl w-[220px] sm:w-[260px] lg:w-full">
                  <PersonProfileImage
                    personId={personId}
                    name={person.name || "Person"}
                    profilePath={person.profile_path}
                    imageSrc={
                      person.profile_path
                        ? tmdbImage.profile(person.profile_path, "h632")
                        : undefined
                    }
                    monochrome={isDeceasedAsOfToday(deathday)}
                  />
                </div>
              </div>

              <div className="lg:col-span-2">
                <div className="bg-black/60 backdrop-blur-md border border-white/20 rounded-lg p-5 space-y-4 shadow-xl">
                  <h1 className="text-2xl md:text-3xl font-bold text-white">
                    {person.name}
                  </h1>

                  <div className="space-y-2.5">
                    {person.birthday && (
                      <div className="flex items-center space-x-3">
                        <Calendar size={16} className="text-gray-400" />
                        <span className="text-white">
                          Born:{" "}
                          {new Date(person.birthday).toLocaleDateString(
                            "en-US",
                            { timeZone: "UTC" },
                          )}
                        </span>
                      </div>
                    )}

                    {deathday && deathday.trim() !== "" && (
                      <div className="flex items-center space-x-3">
                        <Calendar size={16} className="text-gray-400" />
                        <span className="text-white">
                          Died:{" "}
                          {new Date(deathday).toLocaleDateString("en-US", {
                            timeZone: "UTC",
                          })}
                        </span>
                      </div>
                    )}

                    {person.place_of_birth && (
                      <div className="flex items-center space-x-3">
                        <MapPin size={16} className="text-gray-400" />
                        <span className="text-white">
                          {person.place_of_birth}
                        </span>
                      </div>
                    )}

                    {person.known_for_department && (
                      <div className="flex items-center space-x-3">
                        <User size={16} className="text-gray-400" />
                        <span className="text-white">
                          Known for: {person.known_for_department}
                        </span>
                      </div>
                    )}
                  </div>

                  {person.biography && (
                    <BiographyReadMore biography={person.biography} />
                  )}
                </div>
              </div>
            </div>

            <div
              id="section-filmography"
              className="scroll-mt-24 bg-black/60 backdrop-blur-md border border-white/20 rounded-lg p-5 shadow-xl"
            >
              <div className="space-y-2 mb-5">
                <h2 className="text-xl font-bold text-white">Filmography</h2>
                <p className="text-sm text-gray-300">
                  All movies and TV shows featuring {person.name}.
                </p>
              </div>

              <PersonFilmography
                personId={personId}
                initialFilmography={initialFilmography}
              />
            </div>
          </ContentContainer>
        </div>
      </div>
    </PageContainer>
  );
}
