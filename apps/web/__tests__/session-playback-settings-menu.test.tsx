import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";

// Seed the keys before Vidstack's default layout module reads its font signals.
localStorage.setItem("vds-player:font-size", "200%");
localStorage.setItem("vds-player:text-bg-opacity", "70%");
const { MediaPlayer, Menu } = await import("@vidstack/react");
const { DefaultVideoLayout, defaultLayoutIcons } = await import(
  "@vidstack/react/player/layouts/default"
);
const { SessionPlaybackSettingsMenu } = await import(
  "@/components/media/controls/session-playback-settings-menu"
);

// Vidstack's slider schedules animation frames that can land after teardown.
const pendingFrames = new Set<ReturnType<typeof setTimeout>>();
const stubAnimationFrames = () => {
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    const id = setTimeout(() => {
      pendingFrames.delete(id);
      callback(performance.now());
    }, 16);
    pendingFrames.add(id);
    return id as unknown as number;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => {
    const timer = id as unknown as ReturnType<typeof setTimeout>;
    clearTimeout(timer);
    pendingFrames.delete(timer);
  });
};

afterEach(() => {
  for (const id of pendingFrames) clearTimeout(id);
  pendingFrames.clear();
  cleanup();
  for (const id of pendingFrames) clearTimeout(id);
  pendingFrames.clear();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("does not restore Vidstack's saved caption styling through its settings menu", async () => {
  stubAnimationFrames();
  vi.stubGlobal(
    "VTTCue",
    class {
      constructor(
        public startTime: number,
        public endTime: number,
        public text: string,
      ) {}
    },
  );
  const write = vi.spyOn(Storage.prototype, "setItem");
  const view = render(
    <MediaPlayer viewType="video" streamType="on-demand" load="eager">
      <DefaultVideoLayout
        icons={defaultLayoutIcons}
        smallLayoutWhen={false}
        slots={{
          settingsMenu: (
            <SessionPlaybackSettingsMenu
              subtitleSettings={<Menu.Button>Subtitle Settings</Menu.Button>}
            />
          ),
        }}
      />
    </MediaPlayer>,
  );
  await waitFor(() =>
    expect(
      screen.getByRole("button", { name: "Playback settings" }),
    ).toBeInTheDocument(),
  );
  const player = view.container.querySelector("[data-media-player]");
  expect(player?.getAttribute("style") ?? "").not.toContain(
    "--media-user-font-size",
  );
  expect(player?.getAttribute("style") ?? "").not.toContain(
    "--media-user-text-bg-opacity",
  );
  expect(write).not.toHaveBeenCalled();
  const settings = screen.getByText("Subtitle Settings");
  expect(settings.closest(".vds-menu-items")).toHaveClass(
    "vds-settings-menu-items",
  );
});
