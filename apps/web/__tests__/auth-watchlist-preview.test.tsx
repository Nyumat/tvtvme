import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AuthWatchlistPreview } from "@/components/auth/auth-watchlist-preview";

vi.mock("sonner", () => ({
  toast: {
    success: vi.fn(),
    error: vi.fn(),
  },
}));

describe("AuthWatchlistPreview", () => {
  afterEach(() => {
    cleanup();
    vi.clearAllMocks();
  });

  it("keeps posters as selection controls and links only play", () => {
    render(<AuthWatchlistPreview />);

    expect(
      screen.getByRole("option", { name: "Dune: Part Two" }),
    ).not.toHaveAttribute("href");
    expect(
      screen.getByRole("link", { name: "Play Stranger Things" }),
    ).toHaveAttribute(
      "href",
      "/tvshows/66732?season=4&episode=7&autoplay=true",
    );
    expect(screen.queryByRole("link", { name: "Stranger Things" })).toBeNull();
  });

  it("switches the active title without leaving the card", () => {
    render(<AuthWatchlistPreview />);

    fireEvent.click(screen.getByRole("option", { name: "The Fall Guy" }));

    expect(screen.getByText("The Fall Guy")).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Play The Fall Guy" }),
    ).toHaveAttribute("href", "/movies/746036?autoplay=true");
    expect(screen.queryByRole("link", { name: "The Fall Guy" })).toBeNull();
  });

  it("toggles the watchlist bookmark without asking you to sign in", () => {
    render(<AuthWatchlistPreview />);

    const add = screen.getByRole("button", { name: "Add to watchlist" });
    fireEvent.click(add);
    expect(
      screen.getByRole("button", { name: "Remove from watchlist" }),
    ).toHaveAttribute("aria-pressed", "true");
    expect(toast.success).toHaveBeenCalledWith("Saved to Watching (S4:E7)");
    expect(toast.error).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole("option", { name: "The Fall Guy" }));
    const remove = screen.getByRole("button", {
      name: "Remove from watchlist",
    });
    fireEvent.click(remove);
    expect(toast.success).toHaveBeenCalledWith("Removed from watchlist");
    expect(
      screen.getByRole("button", { name: "Add to watchlist" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("option", { name: "The Fall Guy" }),
    ).toBeInTheDocument();
  });
});
