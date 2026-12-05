/**
 * Load one people page when the sentinel is actually reached, then wait until
 * it leaves the screen before it can load another. A held page (biographies
 * still settling) does not count as reaching the bottom.
 */
export function nextPeoplePageGate(
  inView: boolean,
  isLoading: boolean,
  hasMore: boolean,
  armed: boolean,
  held: boolean,
): { load: boolean; armed: boolean } {
  if (!inView) return { load: false, armed: held ? armed : true };
  if (held || !armed || isLoading || !hasMore) {
    return { load: false, armed };
  }
  return { load: true, armed: false };
}
