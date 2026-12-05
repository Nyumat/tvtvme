type PersonCardCredit = {
  poster_path?: string | null;
  backdrop_path?: string | null;
};

export type PersonCardSource = {
  profile_path?: string | null;
  known_for?: PersonCardCredit[] | null;
};

/**
 * Search payload can fill the portrait, backdrop, and known-for row.
 * Biography is checked separately once the profile request returns.
 */
export function personHasRichCard(person: PersonCardSource): boolean {
  const illustrated = (person.known_for ?? []).filter(
    (credit) => credit.backdrop_path || credit.poster_path,
  );
  const hasBackdrop = illustrated.some((credit) => credit.backdrop_path);
  return Boolean(person.profile_path) && hasBackdrop && illustrated.length >= 2;
}

/** Short enough that the profile card would be a heading plus an empty bio. */
export const PERSON_CARD_MIN_BIO_LENGTH = 80;

export function personBiographyFillsCard(biography?: string | null): boolean {
  return (biography?.trim().length ?? 0) >= PERSON_CARD_MIN_BIO_LENGTH;
}
