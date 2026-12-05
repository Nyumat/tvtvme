import { act, cleanup, render, screen } from "@testing-library/react";
import { useEffect, useInsertionEffect, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FramerPageShell } from "@/components/view-transitions/framer-page-shell";

vi.mock("@/lib/view-transitions/use-view-transition-mode", () => ({
  useViewTransitionMode: () => "native",
}));
vi.mock("@/components/view-transitions/page-view-transition", () => ({
  PageViewTransition: ({ children }: { children: ReactNode }) => children,
}));
const mounted = vi.fn();
function Content() {
  useEffect(() => {
    mounted();
  }, []);
  return <p>Route content</p>;
}
function HistoryCommit({ path, replace }: { path: string; replace: boolean }) {
  useInsertionEffect(() => {
    if (replace) window.history.replaceState({}, "", path);
    else window.history.pushState({}, "", path);
  }, [path, replace]);
  return null;
}
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  mounted.mockClear();
});
describe("page shell history subscription", () => {
  it.each([false, true])(
    "defers insertion-effect history notifications (replace=%s)",
    async (replace) => {
      window.history.replaceState({}, "", "/");
      const errors = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      function route(path: string) {
        return (
          <>
            <FramerPageShell pathname="/">
              <Content />
            </FramerPageShell>
            <HistoryCommit path={path} replace={replace} />
          </>
        );
      }
      const view = render(route("/"));
      await act(async () => {
        // Flush the initial history notification.
      });
      expect(mounted).toHaveBeenCalledTimes(1);
      await act(async () => {
        view.rerender(route("/movies"));
      });
      expect(window.location.pathname).toBe("/movies");
      expect(screen.getByText("Route content")).toBeVisible();
      expect(mounted).toHaveBeenCalledTimes(2);
      expect(errors.mock.calls.flat().join(" ")).not.toContain(
        "useInsertionEffect must not schedule updates",
      );
      await act(async () => {
        window.history.replaceState({}, "", "/movies?q=test");
      });
      expect(mounted).toHaveBeenCalledTimes(2);
      await act(async () => {
        window.history.replaceState({}, "", "/");
        window.dispatchEvent(new PopStateEvent("popstate"));
      });
      expect(mounted).toHaveBeenCalledTimes(3);
    },
  );
});
