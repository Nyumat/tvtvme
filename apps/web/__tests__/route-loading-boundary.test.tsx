import { act, cleanup, render, screen } from "@testing-library/react";
import { Component, Suspense, startTransition, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RouteLoadingBoundary } from "@/components/view-transitions/route-loading-boundary";
import { runWithNavigationActivity } from "@/lib/navigation/navigation-activity";
import { RequestCatalogCardStyle } from "@/components/providers/request-catalog-card-style";

afterEach(cleanup);

function deferredRoute(label: string) {
  let ready = false;
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return {
    Content() {
      if (!ready) throw promise;
      return <h1>{label}</h1>;
    },
    resolve() {
      ready = true;
      resolve();
    },
  };
}

class RouteErrorBoundary extends Component<
  { children: ReactNode },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    return this.state.failed ? (
      <h1>Destination unavailable</h1>
    ) : (
      this.props.children
    );
  }
}

function route(key: string, children: ReactNode) {
  return (
    <RouteLoadingBoundary>
      <div key={key}>{children}</div>
    </RouteLoadingBoundary>
  );
}

describe("route loading continuity", () => {
  it("shows a home layout before the route arrives, then reveals sections independently", async () => {
    const first = deferredRoute("Featured titles");
    const recommendations = deferredRoute("Recommendations");
    render(
      <RequestCatalogCardStyle fallback="backdrop">
        <RouteLoadingBoundary>
          <first.Content />
          <Suspense fallback={<p>Loading recommendations</p>}>
            <recommendations.Content />
          </Suspense>
        </RouteLoadingBoundary>
      </RequestCatalogCardStyle>,
    );

    const home = screen.getByRole("region", { name: "Loading home page" });
    expect(home).toBeVisible();
    expect(
      screen.getByRole("region", { name: "Loading featured titles" }),
    ).toBeVisible();
    const cards = home.querySelectorAll(".catalog-grid-tile-skeleton");
    expect(cards.length).toBeGreaterThan(0);
    for (const card of cards) expect(card).toHaveClass("aspect-video");

    await act(async () => first.resolve());
    expect(
      screen.getByRole("heading", { name: "Featured titles" }),
    ).toBeVisible();
    expect(screen.getByText("Loading recommendations")).toBeVisible();
    expect(
      screen.queryByRole("region", { name: "Loading home page" }),
    ).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();

    await act(async () => recommendations.resolve());
    expect(
      screen.getByRole("heading", { name: "Recommendations" }),
    ).toBeVisible();
  });

  it("retains a person page until a new filmography destination is ready", async () => {
    const next = deferredRoute("Movie");
    const view = render(route("person", <h1>Person filmography</h1>));
    act(() =>
      startTransition(() => view.rerender(route("movie", <next.Content />))),
    );
    expect(
      screen.getByRole("heading", { name: "Person filmography" }),
    ).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await act(async () => next.resolve());
    expect(screen.getByRole("heading", { name: "Movie" })).toBeVisible();
    expect(screen.queryByText("Person filmography")).not.toBeInTheDocument();
  });

  it("shows initial activity and still reveals the first route", async () => {
    const first = deferredRoute("Direct detail");
    render(route("direct", <first.Content />));
    expect(screen.getByRole("progressbar")).toHaveAccessibleName(
      "Loading page",
    );
    expect(screen.getByRole("progressbar")).not.toHaveAttribute(
      "aria-valuenow",
    );
    await act(async () => first.resolve());
    expect(
      await screen.findByRole("heading", { name: "Direct detail" }),
    ).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows activity over retained content until a tracked navigation resolves", async () => {
    const next = deferredRoute("Anime destination");
    const view = render(route("origin", <h1>Origin</h1>));
    act(() =>
      runWithNavigationActivity(() =>
        view.rerender(route("anime", <next.Content />)),
      ),
    );
    expect(screen.getByRole("heading", { name: "Origin" })).toBeVisible();
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    await act(async () => next.resolve());
    expect(
      screen.getByRole("heading", { name: "Anime destination" }),
    ).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("lets the latest navigation win when an earlier route resolves late", async () => {
    const stale = deferredRoute("Stale movie");
    const latest = deferredRoute("Latest person");
    const view = render(route("origin", <h1>Origin</h1>));
    act(() =>
      runWithNavigationActivity(() =>
        view.rerender(route("stale", <stale.Content />)),
      ),
    );
    act(() =>
      runWithNavigationActivity(() =>
        view.rerender(route("latest", <latest.Content />)),
      ),
    );
    await act(async () => stale.resolve());
    expect(screen.getByRole("heading", { name: "Origin" })).toBeVisible();
    expect(screen.queryByText("Stale movie")).not.toBeInTheDocument();
    expect(screen.getAllByRole("progressbar")).toHaveLength(1);
    await act(async () => latest.resolve());
    expect(
      screen.getByRole("heading", { name: "Latest person" }),
    ).toBeVisible();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });
  it("keeps content across nested layout and page loading boundaries", async () => {
    const next = deferredRoute("Anime hero");
    const view = render(route("person", <h1>Person</h1>));
    act(() =>
      startTransition(() =>
        view.rerender(
          route(
            "anime",
            <div>
              <next.Content />
            </div>,
          ),
        ),
      ),
    );
    expect(screen.getByRole("heading", { name: "Person" })).toBeVisible();
    await act(async () => next.resolve());
    expect(screen.getByRole("heading", { name: "Anime hero" })).toBeVisible();
  });

  it("allows sections to load without withholding a ready hero", async () => {
    const section = deferredRoute("Cast");
    render(
      route(
        "detail",
        <>
          <h1>Ready hero</h1>
          <Suspense fallback={null}>
            <section.Content />
          </Suspense>
        </>,
      ),
    );
    expect(screen.getByRole("heading", { name: "Ready hero" })).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    await act(async () => section.resolve());
    expect(screen.getByRole("heading", { name: "Cast" })).toBeVisible();
  });
  it("can cancel a pending destination without waiting for it", () => {
    const neverReady = deferredRoute("Unused destination");
    const view = render(route("origin", <h1>Origin</h1>));
    act(() =>
      runWithNavigationActivity(() =>
        view.rerender(route("pending", <neverReady.Content />)),
      ),
    );
    act(() =>
      runWithNavigationActivity(() =>
        view.rerender(route("origin", <h1>Origin</h1>)),
      ),
    );
    expect(screen.getByRole("heading", { name: "Origin" })).toBeVisible();
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.queryByRole("progressbar")).not.toBeInTheDocument();
  });

  it("shows the route error instead of waiting forever after a request failure", async () => {
    const pending = deferredRoute("Retry");
    const errorLog = vi
      .spyOn(console, "error")
      .mockImplementation(() => undefined);
    let failed = false;
    function FailingDestination() {
      if (failed) throw new Error("Request failed");
      return <pending.Content />;
    }
    const view = render(
      <RouteErrorBoundary>
        {route("origin", <h1>Origin</h1>)}
      </RouteErrorBoundary>,
    );
    act(() =>
      startTransition(() =>
        view.rerender(
          <RouteErrorBoundary>
            {route("failed", <FailingDestination />)}
          </RouteErrorBoundary>,
        ),
      ),
    );
    expect(screen.getByRole("heading", { name: "Origin" })).toBeVisible();
    failed = true;
    await act(async () => pending.resolve());
    expect(
      screen.getByRole("heading", { name: "Destination unavailable" }),
    ).toBeVisible();
    errorLog.mockRestore();
  });
});
