import { PeopleCatalogBoard } from "@/components/person/people-catalog-board";
import type { PersonSearchResult } from "@/hooks/use-people-search";
import { fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("@/components/search/search-people-board", () => ({
  SearchPeopleBoard: ({
    people,
    query,
  }: {
    people: PersonSearchResult[];
    query: string;
  }) => (
    <div data-testid="mock-search-people-board" data-query={query}>
      {people.map((person) => person.name).join(", ")}
    </div>
  ),
}));

vi.mock("@/components/search/search-dialog-people", () => ({
  SearchDialogPeople: ({
    query,
    variant,
    selectionMode,
  }: {
    query: string;
    variant?: string;
    selectionMode?: string;
  }) => (
    <div
      data-testid="mock-search-dialog-people"
      data-query={query}
      data-variant={variant}
      data-selection-mode={selectionMode}
    />
  ),
}));

vi.mock("@/components/shared/list-pagination", () => ({
  ListPagination: ({
    currentPage,
    totalPages,
  }: {
    currentPage: number;
    totalPages: number;
  }) => (
    <div
      data-testid="mock-list-pagination"
      data-page={currentPage}
      data-total={totalPages}
    />
  ),
}));

const samplePeople: PersonSearchResult[] = [
  {
    id: 1,
    name: "Cillian Murphy",
    profile_path: "/cillian.jpg",
    known_for_department: "Acting",
    known_for: [],
  },
];

describe("PeopleCatalogBoard", () => {
  it("renders the large people search bar, default catalog board, and pagination when query is empty", () => {
    render(
      <PeopleCatalogBoard
        people={samplePeople}
        currentPage={2}
        totalPages={10}
      />,
    );

    expect(screen.getByTestId("people-catalog-search-input")).toHaveAttribute(
      "placeholder",
      "Search actors, directors, and creators...",
    );
    expect(screen.getByTestId("people-catalog-board")).toBeInTheDocument();
    expect(screen.getByTestId("mock-list-pagination")).toHaveAttribute(
      "data-page",
      "2",
    );
    expect(
      screen.queryByTestId("mock-search-dialog-people"),
    ).not.toBeInTheDocument();
  });

  it("swaps the catalog board and pagination for exclusive people search results when typing, and restores on clear", () => {
    render(
      <PeopleCatalogBoard
        people={samplePeople}
        currentPage={1}
        totalPages={5}
      />,
    );

    const input = screen.getByTestId("people-catalog-search-input");
    fireEvent.change(input, { target: { value: "  Christopher Nolan  " } });

    const peopleSearch = screen.getByTestId("mock-search-dialog-people");
    expect(peopleSearch).toHaveAttribute("data-query", "Christopher Nolan");
    expect(peopleSearch).toHaveAttribute("data-variant", "cards");
    expect(peopleSearch).toHaveAttribute("data-selection-mode", "navigate");
    expect(
      screen.queryByTestId("people-catalog-board"),
    ).not.toBeInTheDocument();
    expect(
      screen.queryByTestId("mock-list-pagination"),
    ).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId("people-catalog-search-clear"));

    expect(screen.getByTestId("people-catalog-board")).toBeInTheDocument();
    expect(screen.getByTestId("mock-list-pagination")).toBeInTheDocument();
    expect(
      screen.queryByTestId("mock-search-dialog-people"),
    ).not.toBeInTheDocument();
  });
});
