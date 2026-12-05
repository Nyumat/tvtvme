// Hold the resolved value for this process. Clearing it on settle makes the
// next caller re-decode the cached payload.
export const shareResolved = <T>(
  read: () => Promise<T> | null,
  write: (value: Promise<T> | null) => void,
  load: () => Promise<T>,
): Promise<T> => {
  const existing = read();
  if (existing) return existing;

  const pending = load().catch((error: unknown) => {
    if (read() === pending) write(null);
    throw error;
  });
  write(pending);
  return pending;
};
