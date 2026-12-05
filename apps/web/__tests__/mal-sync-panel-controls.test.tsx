import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MalSyncPanel } from "@/components/settings/mal-sync-panel";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("MyAnimeList account controls", () => {
  it("keeps connected account actions collapsed until Manage is opened", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ connected: true, malUsername: "test-user" }),
            { status: 200 },
          ),
        ),
    );
    render(<MalSyncPanel isSignedIn />);
    expect(
      await screen.findByText("Connected as test-user"),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Disconnect" }),
    ).not.toBeInTheDocument();
    const manage = screen.getByRole("button", { name: "Manage" });
    fireEvent.click(manage);
    expect(manage).toHaveAttribute("aria-expanded", "true");
    expect(
      screen.getByRole("button", { name: "Sync now" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("button", { name: "Disconnect" }),
    ).toBeInTheDocument();
    fireEvent.click(manage);
    expect(
      screen.queryByRole("button", { name: "Disconnect" }),
    ).not.toBeInTheDocument();
  });

  it("offers reconnection when account authorization has expired", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValue(
          new Response(
            JSON.stringify({ connected: false, reauthRequired: true }),
            { status: 200 },
          ),
        ),
    );
    render(<MalSyncPanel isSignedIn />);
    expect(
      await screen.findByRole("button", { name: "Reconnect" }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("button", { name: "Manage" }),
    ).not.toBeInTheDocument();
  });
});
