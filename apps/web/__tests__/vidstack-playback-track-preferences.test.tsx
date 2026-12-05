import { act, render } from "@testing-library/react";
import {
  MediaPlayer,
  TextTrack,
  type MediaPlayerInstance,
} from "@vidstack/react";
import { createRef } from "react";
import { expect, it } from "vitest";

import { usePlaybackTrackPreferences } from "@/hooks/use-playback-track-preferences";
import { publishClosestEnglishTrackId } from "@/lib/playback/subtitle-timeline";
import { getTrackPreferences } from "@/lib/playback/track-preferences-storage";

it("restores the exact caption after replacement and honors explicit Off", () => {
  const playerRef = createRef<MediaPlayerInstance>();
  const progressKey = {
    mediaType: "tv" as const,
    contentId: 76479,
    seasonNumber: 5,
    episodeNumber: 1,
  };
  const sourceKey = "vidzee";
  const scopeKey = "tv:76479";

  function Player() {
    usePlaybackTrackPreferences(playerRef, progressKey, sourceKey, null, {
      preferEnglishSubtitles: true,
    });
    return <MediaPlayer ref={playerRef}>{null}</MediaPlayer>;
  }

  render(<Player />);
  const player = playerRef.current!;
  const caption = (id: string, label: string) =>
    new TextTrack({ id, label, language: "en", kind: "subtitles" });
  const english = caption("english", "English");
  const english5 = caption("english-5", "English 5");
  const replacement = caption("english-5", "English 5");

  act(() => {
    player.textTracks.add(english);
    player.textTracks.add(english5);
  });
  expect(player.textTracks.selected).toBe(english);

  const captionRequest = new Event("media-text-track-change-request");
  act(() => english5.setMode("showing", captionRequest));
  expect(player.textTracks.selected).toBe(english5);

  act(() => player.textTracks.remove(english5));
  expect(getTrackPreferences(scopeKey)?.subtitleLang).toBe("en");

  act(() => {
    player.textTracks.add(replacement);
    publishClosestEnglishTrackId(scopeKey, sourceKey, english.id);
  });
  expect(player.textTracks.selected).toBe(replacement);

  act(() => replacement.setMode("disabled", captionRequest));
  expect(getTrackPreferences(scopeKey)?.subtitleLang).toBe("off");

  act(() => {
    player.textTracks.remove(replacement);
    player.textTracks.add(caption("english-5", "English 5"));
  });
  expect(player.textTracks.selected).toBeNull();
});
