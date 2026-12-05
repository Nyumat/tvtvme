import type { ReactNode } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getDefaultSiteFlags } from "@/lib/flags/site-flags";
import {
  usePlaybackModeStore,
  scrapeServer,
} from "@/lib/stores/playback-mode-store";
import { useEmbedServerStore } from "@/lib/stores/embed-server-store";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { videoServers } from "@/lib/stores/video-servers";
let flags = getDefaultSiteFlags();
vi.mock("@/components/providers/feature-flags-provider", () => ({
  useFeatureFlags: () => flags,
  useFeatureFlagsReady: () => true,
}));
vi.mock("@/components/ui/dropdown-menu", () => {
  const Container = ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  );
  return {
    DropdownMenu: Container,
    DropdownMenuContent: Container,
    DropdownMenuTrigger: Container,
    DropdownMenuLabel: Container,
    DropdownMenuRadioGroup: Container,
    DropdownMenuRadioItem: Container,
    DropdownMenuSeparator: () => <hr />,
    DropdownMenuItem: ({
      children,
      onSelect,
      disabled,
      "aria-current": ariaCurrent,
    }: {
      children: ReactNode;
      onSelect?: (event: Event) => void;
      disabled?: boolean;
      "aria-current"?:
        | "true"
        | "false"
        | "page"
        | "step"
        | "location"
        | "date"
        | "time"
        | boolean;
    }) => (
      <button
        type="button"
        disabled={disabled}
        aria-current={ariaCurrent}
        onClick={() => onSelect?.(new Event("select"))}
      >
        {children}
      </button>
    ),
  };
});
import { ServerSelector } from "@/components/media/controls/server-selector";
beforeEach(() => {
  flags = getDefaultSiteFlags();
  flags.proxyModeOnly = false;
  flags.iframeModeOnly = false;
  flags.locks.playbackMode = false;
  flags.defaultProxyPlayback = true;
  flags.directScrapeProviderAvailable = true;
  flags.embedProviders = Object.fromEntries(
    videoServers.map((server) => [server.id, true]),
  );
  usePlaybackModeStore.setState({
    selectedServer: scrapeServer,
    hasUserSelectedPlaybackServer: false,
  });
  useEmbedServerStore.setState({
    unavailableServerIds: [],
    serverOverrides: [],
  });
});
afterEach(cleanup);
it("reflects actual iframe selection despite a proxy default and switches both ways", () => {
  usePlaybackModeStore.setState({ selectedServer: videoServers[0]! });
  render(<ServerSelector />);
  expect(screen.getByRole("radio", { name: "Iframe" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
  fireEvent.click(screen.getByRole("radio", { name: "Proxy" }));
  expect(usePlaybackModeStore.getState().selectedServer.id).toBe("scrape");
  expect(useAppSettingsStore.getState().noAdsMode).toBe(true);
  fireEvent.click(screen.getByRole("radio", { name: "Iframe" }));
  expect(usePlaybackModeStore.getState().selectedServer.id).not.toBe("scrape");
  expect(useAppSettingsStore.getState().noAdsMode).toBe(false);
  expect(screen.getByRole("radio", { name: "Iframe" })).toHaveAttribute(
    "aria-checked",
    "true",
  );
});
it("skips unavailable iframe servers when changing modes", () => {
  useEmbedServerStore.setState({ unavailableServerIds: [videoServers[0]!.id] });
  render(<ServerSelector />);
  fireEvent.click(screen.getByRole("radio", { name: "Iframe" }));
  expect(usePlaybackModeStore.getState().selectedServer.id).not.toBe(
    videoServers[0]!.id,
  );
  expect(usePlaybackModeStore.getState().selectedServer.id).not.toBe("scrape");
});
it.each(["error", "idle", "scraping", "playing"] as const)(
  "retains selected provider during %s",
  (status) => {
    render(
      <ServerSelector
        scrapeStatus={status}
        activeScrapeProviderId="bingr"
        scrapeProviders={[{ providerId: "bingr", name: "Bingr" }]}
        scrapeItems={[
          { providerId: "bingr", name: "Bingr", status: "failure" },
        ]}
      />,
    );
    const current = screen.getByRole("button", { name: "Bingr" });
    expect(current).toHaveAttribute("aria-current", "true");
    expect(current).not.toHaveTextContent("Selected");
    expect(current).not.toHaveTextContent("Quality unknown");
    expect(current.querySelector("svg")).toBeNull();
  },
);
it("allows retrying a source that failed earlier for this title", () => {
  const onSelectScrapeProvider = vi.fn();
  render(
    <ServerSelector
      onSelectScrapeProvider={onSelectScrapeProvider}
      scrapeStatus="playing"
      activeScrapeProviderId="direct"
      activeScrapeProviderName="Direct"
      scrapeProviders={[
        { providerId: "direct", name: "Direct" },
        { providerId: "bingr", name: "Bingr" },
      ]}
      scrapeItems={[
        { providerId: "direct", name: "Direct", status: "success" },
        { providerId: "bingr", name: "Bingr", status: "failure" },
      ]}
    />,
  );

  fireEvent.click(screen.getByRole("button", { name: "Bingr" }));
  expect(onSelectScrapeProvider).toHaveBeenCalledWith("bingr");
  expect(
    screen.getAllByRole("button", { name: "Direct" }).length,
  ).toBeGreaterThan(0);
});
it("lists sources by name, with no status line on the current one", () => {
  render(
    <ServerSelector
      scrapeStatus="playing"
      activeScrapeProviderId="vidrock"
      scrapeProviders={[
        { providerId: "vidrock", name: "VidRock" },
        { providerId: "bingr", name: "Bingr" },
      ]}
      scrapeItems={[
        {
          providerId: "vidrock",
          name: "VidRock",
          status: "success",
          quality: "Quality unknown",
        },
        { providerId: "bingr", name: "Bingr", status: "success" },
      ]}
    />,
  );
  const current = screen.getByRole("button", { name: "VidRock" });
  expect(current).toHaveAttribute("aria-current", "true");
  expect(current).not.toHaveTextContent("Selected");
  expect(current).not.toHaveTextContent("Quality unknown");
  expect(current.querySelector("svg")).toBeNull();
  const other = screen.getByRole("button", { name: "Bingr" });
  expect(other).not.toHaveAttribute("aria-current", "true");
  expect(other.querySelector("svg")).toBeNull();
});
it("shows selection in the nested iframe group and alongside an options arrow", () => {
  const server = videoServers.find((entry) => entry.id === "vidnest")!;
  usePlaybackModeStore.setState({ selectedServer: server });
  render(<ServerSelector />);
  expect(screen.getByRole("button", { name: "More" })).toHaveAttribute(
    "aria-current",
    "true",
  );
  fireEvent.click(screen.getByRole("button", { name: "More" }));
  const provider = screen.getByRole("button", { name: server.name });
  expect(provider).toHaveAttribute("aria-current", "true");
  fireEvent.click(provider);
  expect(screen.getByRole("button", { name: server.name })).toHaveAttribute(
    "aria-current",
    "true",
  );
});
