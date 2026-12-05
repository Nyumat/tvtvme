"use client";

import type { ReactNode } from "react";
import {
  Menu,
  useAudioOptions,
  useCaptionOptions,
  usePlaybackRateOptions,
  useVideoQualityOptions,
} from "@vidstack/react";
import {
  DefaultMenuButton,
  defaultLayoutIcons,
} from "@vidstack/react/player/layouts/default";

import {
  ScrapeAudioVariantMenu,
  type ScrapeAudioVariantMenuProps,
} from "@/components/media/controls/scrape-audio-variant-menu";
import { groupCaptionOptions } from "@/lib/playback/caption-menu";
import {
  orderSpokenAudioMenu,
  spokenLanguageCode,
} from "@/lib/scrape/spoken-audio";

export type VidstackHlsAudioMenu = {
  tracks: { index: number; label: string; lang: string }[];
  selectedIndex: number;
  onSelect: (index: number) => void;
};

type Option = {
  label: string;
  value: string;
  select: (trigger?: Event) => void;
};

function OptionsMenu({
  label,
  options,
  selectedValue,
  disabled,
  hint,
}: {
  label: string;
  options: readonly Option[];
  selectedValue?: string;
  disabled: boolean;
  hint?: string;
}) {
  if (disabled) return null;
  return (
    <Menu.Root className="vds-menu">
      <DefaultMenuButton
        label={label}
        hint={
          hint ??
          options.find((option) => option.value === selectedValue)?.label
        }
      />
      <Menu.Items className="vds-menu-items">
        <Menu.RadioGroup className="vds-radio-group" value={selectedValue}>
          {options.map((option) => (
            <Menu.Radio
              key={option.value}
              value={option.value}
              className="vds-radio"
              onSelect={option.select}
            >
              <defaultLayoutIcons.Menu.RadioCheck className="vds-icon" />
              <span className="vds-radio-label">{option.label}</span>
            </Menu.Radio>
          ))}
        </Menu.RadioGroup>
      </Menu.Items>
    </Menu.Root>
  );
}

function CaptionMenu() {
  const captions = useCaptionOptions();
  const { provider, off, groups } = groupCaptionOptions(captions);
  if (captions.disabled) return null;
  return (
    <Menu.Root className="vds-menu">
      <DefaultMenuButton
        label="Captions"
        hint={
          captions.find((option) => option.value === captions.selectedValue)
            ?.label
        }
      />
      <Menu.Items className="vds-menu-items">
        {provider ? (
          <div className="vds-menu-section-title">{provider}</div>
        ) : null}
        <Menu.RadioGroup
          className="vds-radio-group"
          value={captions.selectedValue}
        >
          {(off ? [off] : []).map((option) => (
            <Menu.Radio
              key={option.value}
              value={option.value}
              className="vds-radio"
              onSelect={option.select}
            >
              <defaultLayoutIcons.Menu.RadioCheck className="vds-icon" />
              <span className="vds-radio-label">{option.label}</span>
            </Menu.Radio>
          ))}
        </Menu.RadioGroup>
        {groups.map((group) =>
          group.options.length === 1 ? (
            <Menu.RadioGroup
              key={group.label}
              className="vds-radio-group"
              value={captions.selectedValue}
            >
              {group.options.map((option) => (
                <Menu.Radio
                  key={option.value}
                  value={option.value}
                  className="vds-radio"
                  onSelect={option.select}
                >
                  <defaultLayoutIcons.Menu.RadioCheck className="vds-icon" />
                  <span className="vds-radio-label">{option.label}</span>
                </Menu.Radio>
              ))}
            </Menu.RadioGroup>
          ) : (
            <OptionsMenu
              key={group.label}
              label={group.label}
              hint={`${group.options.length} files${group.options.some((option) => option.value === captions.selectedValue) ? " · Selected" : ""}`}
              options={group.options}
              selectedValue={captions.selectedValue}
              disabled={false}
            />
          ),
        )}
      </Menu.Items>
    </Menu.Root>
  );
}

/** Avoid Vidstack's default settings menu, which restores and saves font CSS through localStorage. */
const spokenAudioLabel = (version: { label: string; original?: boolean }) =>
  `${version.label}${version.original ? " (Original)" : ""}`;

export function SessionPlaybackSettingsMenu({
  children,
  subtitleSettings,
  audioVariant,
  hlsAudio,
}: {
  children?: ReactNode;
  subtitleSettings?: ReactNode;
  audioVariant?: ScrapeAudioVariantMenuProps;
  hlsAudio?: VidstackHlsAudioMenu;
}) {
  const audio = useAudioOptions();
  const quality = useVideoQualityOptions();
  const speed = usePlaybackRateOptions();
  const spokenVersions = audioVariant?.audioVersions ?? [];
  const showSpokenAudio = spokenVersions.length > 1;
  const hlsTracks = hlsAudio?.tracks ?? [];
  const showHlsAudio =
    !showSpokenAudio && audio.disabled && hlsTracks.length > 1;
  const orderedHlsTracks = orderSpokenAudioMenu(hlsTracks);
  const selectedHlsIndex =
    hlsAudio && hlsAudio.selectedIndex >= 0
      ? hlsAudio.selectedIndex
      : (orderedHlsTracks.find(
          (track) => spokenLanguageCode(track.lang) === "en",
        )?.index ??
        orderedHlsTracks[0]?.index ??
        -1);
  return (
    <Menu.Root className="vds-settings-menu vds-menu">
      <Menu.Button
        className="vds-menu-button vds-button"
        aria-label="Playback settings"
      >
        <defaultLayoutIcons.Menu.Settings className="vds-icon" />
      </Menu.Button>
      <Menu.Items
        className="vds-settings-menu-items vds-menu-items"
        placement="top end"
      >
        {children}
        <OptionsMenu
          label="Speed"
          options={speed}
          selectedValue={speed.selectedValue}
          disabled={speed.disabled}
        />
        <OptionsMenu
          label="Quality"
          options={quality}
          selectedValue={quality.selectedValue}
          disabled={quality.disabled}
        />
        {showSpokenAudio && audioVariant ? (
          <OptionsMenu
            label="Audio"
            options={audioVariant.audioVersions.map((version) => ({
              label: spokenAudioLabel(version),
              value: version.lang,
              select: () => audioVariant.onAudioLangChange(version.lang),
            }))}
            selectedValue={audioVariant.audioLang}
            disabled={false}
          />
        ) : showHlsAudio && hlsAudio ? (
          <OptionsMenu
            label="Audio"
            options={orderedHlsTracks.map((track) => ({
              label: track.label,
              value: String(track.index),
              select: () => hlsAudio.onSelect(track.index),
            }))}
            selectedValue={String(selectedHlsIndex)}
            disabled={false}
          />
        ) : (
          <OptionsMenu
            label="Audio"
            options={audio}
            selectedValue={audio.selectedValue}
            disabled={audio.disabled}
          />
        )}
        {audioVariant ? (
          <ScrapeAudioVariantMenu
            {...audioVariant}
            includeSpokenAudio={false}
          />
        ) : null}
        <CaptionMenu />
        {subtitleSettings}
      </Menu.Items>
    </Menu.Root>
  );
}
