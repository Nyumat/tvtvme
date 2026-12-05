import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  usePlaybackModeStore,
  scrapeServer,
} from "@/lib/stores/playback-mode-store";
import { useServerStore } from "@/lib/stores/server-store";
import { useEmbedServerStore } from "@/lib/stores/embed-server-store";
import { useAppSettingsStore } from "@/lib/stores/app-settings-store";
import { videoServers } from "@/lib/stores/video-servers";
vi.mock("@/lib/cap/client", () => ({
  fetchWithCapSession: async (_url: string, init: RequestInit) => {
    const { urls } = JSON.parse(init.body as string) as { urls: string[] };
    return Response.json({
      results: urls.map((_, index) => ({
        available: index > 0,
        state: index > 0 ? "available" : "unavailable",
        status: 200,
      })),
    });
  },
}));
beforeEach(() => {
  usePlaybackModeStore.setState(usePlaybackModeStore.getInitialState());
  useEmbedServerStore.setState(useEmbedServerStore.getInitialState());
  useAppSettingsStore.setState({ noAdsMode: false });
});
afterEach(() => vi.unstubAllGlobals());
it("health results update indicators without replacing the selected iframe", async () => {
  const server = videoServers[0]!;
  usePlaybackModeStore.setState({ selectedServer: server });
  await useEmbedServerStore
    .getState()
    .prefetchServerAvailability({ tmdbId: 550, mediaType: "movie" });
  expect(useEmbedServerStore.getState().unavailableServerIds).toContain(
    server.id,
  );
  expect(usePlaybackModeStore.getState().selectedServer.id).toBe(server.id);
});
it("does not silently substitute an overridden source through the compatibility store", () => {
  usePlaybackModeStore.setState({ selectedServer: scrapeServer });
  useEmbedServerStore.setState({
    serverOverrides: [{ serverId: "scrape", isAvailable: false }],
  });
  expect(useServerStore.getState().getAvailableServer(550, "movie").id).toBe(
    "scrape",
  );
});
