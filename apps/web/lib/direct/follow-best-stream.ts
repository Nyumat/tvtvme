/**
 * Before the first frame, follow the best stream in the latest ranked list.
 * After the picture is up, keep the stream that is already playing.
 */
export function followBestDirectStreamIndex(input: {
  settled: boolean;
  bestIndex: number;
  currentIdentity: string | null;
  eligibleIdentities: readonly string[];
}): number {
  if (!input.settled || input.currentIdentity == null) {
    return input.bestIndex;
  }

  const same = input.eligibleIdentities.indexOf(input.currentIdentity);
  return same >= 0 ? same : input.bestIndex;
}
