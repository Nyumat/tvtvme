import { useCallback, useSyncExternalStore } from "react";

type MediaSubscription = {
  media: MediaQueryList;
  listeners: Set<() => void>;
  notify: () => void;
};
const subscriptions = new Map<string, MediaSubscription>();

function getSubscription(query: string): MediaSubscription {
  const existing = subscriptions.get(query);
  if (existing) return existing;
  const listeners = new Set<() => void>();
  const entry = {
    media: window.matchMedia(query),
    listeners,
    notify: () => {
      for (const listener of listeners) listener();
    },
  };
  subscriptions.set(query, entry);
  return entry;
}

const useMedia = (query: string, defaultState?: boolean) => {
  const subscribe = useCallback(
    (onStoreChange: () => void) => {
      const entry = getSubscription(query);
      if (entry.listeners.size === 0)
        entry.media.addEventListener("change", entry.notify);
      entry.listeners.add(onStoreChange);
      return () => {
        entry.listeners.delete(onStoreChange);
        if (entry.listeners.size === 0) {
          entry.media.removeEventListener("change", entry.notify);
          if (subscriptions.get(query) === entry) subscriptions.delete(query);
        }
      };
    },
    [query],
  );

  const getSnapshot = useCallback(
    () => getSubscription(query).media.matches,
    [query],
  );

  const getServerSnapshot = useCallback(() => {
    if (defaultState !== undefined) {
      return defaultState;
    }

    if (process.env.NODE_ENV !== "production") {
      console.warn(
        "`useMedia` When server side rendering, defaultState should be defined to prevent hydration mismatches.",
      );
    }

    return false;
  }, [defaultState]);

  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
};

export default useMedia;
