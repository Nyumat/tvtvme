import { MarkContinueWatchingCompleteControl } from "@/components/home/mark-continue-watching-complete-control";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, test, vi } from "vitest";

describe("MarkContinueWatchingCompleteControl", () => {
  test("opens a confirmation popover and calls onConfirm on Yes", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(
      <MarkContinueWatchingCompleteControl
        title="Dune"
        onConfirm={onConfirm}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Mark Dune as complete" }),
    );

    expect(screen.getByText("Mark as complete?")).toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Yes" }));

    expect(onConfirm).toHaveBeenCalledTimes(1);
    expect(screen.queryByText("Mark as complete?")).not.toBeInTheDocument();
  });

  test("waits for the close animation before confirming", async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();
    let release: (() => void) | undefined;
    const finished = new Promise<Animation>((resolve) => {
      release = () => resolve({} as Animation);
    });
    const original = HTMLElement.prototype.getAnimations;
    HTMLElement.prototype.getAnimations = function getAnimations() {
      if (this.getAttribute("data-state") !== "closed") return [];
      return [
        {
          playState: "running",
          finished,
        },
      ] as unknown as Animation[];
    };

    try {
      render(
        <MarkContinueWatchingCompleteControl
          title="Dune"
          onConfirm={onConfirm}
        />,
      );

      await user.click(
        screen.getByRole("button", { name: "Mark Dune as complete" }),
      );
      await user.click(screen.getByRole("button", { name: "Yes" }));

      expect(onConfirm).not.toHaveBeenCalled();

      release?.();

      await waitFor(() => expect(onConfirm).toHaveBeenCalledTimes(1));
    } finally {
      HTMLElement.prototype.getAnimations = original;
    }
  });

  test.each(["Keep", "Remove"] as const)(
    "offers to remove history after No and handles %s",
    async (choice) => {
      const user = userEvent.setup();
      const onConfirm = vi.fn();
      const onRemove = vi.fn();

      render(
        <MarkContinueWatchingCompleteControl
          title="Dune"
          onConfirm={onConfirm}
          onRemove={onRemove}
        />,
      );

      const trigger = screen.getByRole("button", {
        name: "Mark Dune as complete",
      });
      await user.click(trigger);
      await user.click(screen.getByRole("button", { name: "No" }));

      expect(
        screen.getByText("Remove from watch history?"),
      ).toBeInTheDocument();
      expect(onRemove).not.toHaveBeenCalled();
      expect(screen.getByRole("button", { name: "Keep" })).toHaveFocus();

      await user.click(screen.getByRole("button", { name: choice }));

      expect(onConfirm).not.toHaveBeenCalled();
      expect(onRemove).toHaveBeenCalledTimes(choice === "Remove" ? 1 : 0);
      expect(
        screen.queryByText("Remove from watch history?"),
      ).not.toBeInTheDocument();

      await user.click(trigger);
      expect(screen.getByText("Mark as complete?")).toBeInTheDocument();
    },
  );

  test("disables Yes and No while pending", async () => {
    const user = userEvent.setup();

    render(
      <MarkContinueWatchingCompleteControl
        title="Dune"
        isPending
        onConfirm={vi.fn()}
      />,
    );

    await user.click(
      screen.getByRole("button", { name: "Mark Dune as complete" }),
    );

    expect(screen.getByRole("button", { name: "Yes" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "No" })).toBeDisabled();
  });

  test("stops pointerdown from reaching a parent handler", () => {
    const onParentPointerDown = vi.fn();

    render(
      <div onPointerDown={onParentPointerDown}>
        <MarkContinueWatchingCompleteControl title="Dune" onConfirm={vi.fn()} />
      </div>,
    );

    fireEvent.pointerDown(
      screen.getByRole("button", { name: "Mark Dune as complete" }),
    );

    expect(onParentPointerDown).not.toHaveBeenCalled();
  });
});
