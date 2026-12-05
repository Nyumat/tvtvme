import React from "react";
import { notFound } from "next/navigation";
import { tmdb } from "@/tmdb/api";
import { PersonListType } from "@/tmdb/api";
import {
  fetchPopularPeopleByDepartment,
  type PeopleDepartmentValue,
  type PeopleGenderFilter,
} from "@/lib/person-popular";
import { toPersonSearchResult } from "@/lib/search/to-person-search-result";

import { IndexHeader } from "@/components/catalog/index-header";
import { IndexPage } from "@/components/catalog/index-page";
import { PeopleCatalogBoard } from "./people-catalog-board";

interface PersonListProps {
  list: PersonListType;
  page: string;
  title?: string;
  description?: string;
  department?: PeopleDepartmentValue;
  genderFilter?: PeopleGenderFilter;
}

export const PersonList: React.FC<PersonListProps> = async ({
  list,
  page,
  title,
  description,
  department,
  genderFilter,
}) => {
  const {
    results: people,
    total_pages: totalPages,
    page: currentPage,
  } = department !== undefined
    ? await fetchPopularPeopleByDepartment(department, page, {
        gender: genderFilter,
      })
    : await tmdb.person.list({
        list,
        page,
      });

  if (!people?.length) {
    return notFound();
  }

  return (
    <IndexPage
      header={
        <IndexHeader title={title ?? "People"} description={description} />
      }
    >
      <PeopleCatalogBoard
        key={[page, department ?? "all", genderFilter ?? "all"].join(":")}
        people={people.map(toPersonSearchResult)}
        currentPage={currentPage}
        totalPages={totalPages}
      />
    </IndexPage>
  );
};
