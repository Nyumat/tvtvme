import { create } from "zustand";
import type { ViewTransitionDirection } from "./framer-transitions";

type ViewTransitionState = {
  direction: ViewTransitionDirection;
  setDirection: (direction: ViewTransitionDirection) => void;
  consumeDirection: () => ViewTransitionDirection;
};

export const useViewTransitionStore = create<ViewTransitionState>()(
  (set, get) => ({
    direction: "none",
    setDirection: (direction) => set({ direction }),
    consumeDirection: () => {
      const direction = get().direction;
      if (direction !== "none") {
        set({ direction: "none" });
      }
      return direction;
    },
  }),
);
