export type PeopleSlot = "card" | "poster" | "pending";

export type SettledPeople<T> = {
  cards: T[];
  posters: T[];
};

/**
 * Pack a loaded page into one card group and one poster group.
 * Returns null while any person on that page is still unresolved, so the
 * page can appear once instead of alternating single cards and single posters.
 */
export function partitionSettledPeople<T>(
  people: readonly T[],
  placement: (person: T) => PeopleSlot,
): SettledPeople<T> | null {
  const cards: T[] = [];
  const posters: T[] = [];

  for (const person of people) {
    const slot = placement(person);
    if (slot === "pending") return null;
    if (slot === "card") cards.push(person);
    else posters.push(person);
  }

  return { cards, posters };
}
