import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { useExclusiveViewTransitionName } from "@/lib/view-transitions/exclusive-name";

afterEach(cleanup);

function Named({ name, testId }: { name: string | null; testId: string }) {
  const ref = useExclusiveViewTransitionName(name);
  return <div ref={ref} data-testid={testId} />;
}

const vtn = (el: HTMLElement) =>
  el.style.getPropertyValue("view-transition-name");

describe("useExclusiveViewTransitionName", () => {
  it("applies the name synchronously during commit", () => {
    const { getByTestId } = render(<Named name="media-movies-1" testId="a" />);
    const el = getByTestId("a");

    expect(el).toHaveAttribute("data-view-transition-name", "media-movies-1");
    expect(vtn(el)).toBe("media-movies-1");
    expect(el.style.getPropertyValue("view-transition-class")).toBe(
      "media-zoom",
    );
  });

  it("lets only the last mounted element hold a duplicate name", () => {
    const { getByTestId } = render(
      <>
        <Named name="media-movies-1" testId="a" />
        <Named name="media-movies-1" testId="b" />
      </>,
    );

    expect(getByTestId("a")).not.toHaveAttribute("data-view-transition-name");
    expect(vtn(getByTestId("a"))).toBe("");
    expect(getByTestId("b")).toHaveAttribute(
      "data-view-transition-name",
      "media-movies-1",
    );
  });

  it("applies a name that activates after mount and clears it when removed", () => {
    const { getByTestId, rerender } = render(<Named name={null} testId="a" />);
    expect(getByTestId("a")).not.toHaveAttribute("data-view-transition-name");

    rerender(<Named name="media-movies-1" testId="a" />);
    expect(getByTestId("a")).toHaveAttribute(
      "data-view-transition-name",
      "media-movies-1",
    );

    rerender(<Named name={null} testId="a" />);
    expect(getByTestId("a")).not.toHaveAttribute("data-view-transition-name");
  });

  it("releases the name when the owner unmounts", () => {
    const first = render(<Named name="media-movies-1" testId="a" />);
    expect(first.getByTestId("a")).toHaveAttribute(
      "data-view-transition-name",
      "media-movies-1",
    );

    first.unmount();

    const second = render(<Named name="media-movies-1" testId="b" />);
    expect(second.getByTestId("b")).toHaveAttribute(
      "data-view-transition-name",
      "media-movies-1",
    );
  });
});
