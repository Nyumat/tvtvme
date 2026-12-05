import { create } from "zustand";

type SearchPageQueryState = {
  query: string;
  setQuery: (query: string) => void;
};

/** Search text lives here, not in the address bar. */
export const useSearchPageQueryStore = create<SearchPageQueryState>((set) => ({
  query: "",
  setQuery: (query) => set({ query }),
}));
