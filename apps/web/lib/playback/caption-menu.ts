type CaptionMenuOption = {
  label: string;
  value: string;
  track: { language: string } | null;
  select: (trigger?: Event) => void;
};

const collator = new Intl.Collator("en", {
  numeric: true,
  sensitivity: "base",
});
const languageLabel = (label: string) =>
  label
    .replace(/\s*\d+$/, "")
    .replace(/\s+(?:HI|SDH)$/i, "")
    .trim();

/** Presentation only: keep Vidstack values and callbacks tied to the original tracks. */
export function groupCaptionOptions(options: readonly CaptionMenuOption[]) {
  const tracks = options.filter((option) => option.track !== null);
  const parsed = tracks.map((option) => {
    const [name = option.label, source = ""] = option.label.split(" · ");
    const duplicate = source.match(/\s+(\(\d+\))$/)?.[1];
    return {
      option,
      name: `${name.replace(/(\D)(\d+)$/, "$1 $2")}${duplicate ? ` ${duplicate}` : ""}`,
      provider: source.replace(/\s+\(\d+\)$/, ""),
    };
  });
  const providers = new Set(parsed.map((entry) => entry.provider));
  const provider = providers.size === 1 ? parsed[0]?.provider : undefined;
  const groups = new Map<
    string,
    { label: string; options: CaptionMenuOption[] }
  >();
  for (const entry of parsed) {
    const label =
      languageLabel(entry.option.track?.language || entry.name) || entry.name;
    const key = label.toLowerCase();
    const group = groups.get(key) ?? { label, options: [] };
    group.options.push({
      ...entry.option,
      label: `${entry.name}${!provider && entry.provider ? ` · ${entry.provider}` : ""}`,
    });
    groups.set(key, group);
  }
  return {
    provider,
    off: options.find((option) => option.track === null),
    groups: [...groups.values()]
      .sort((a, b) => collator.compare(a.label, b.label))
      .map((group) => ({
        ...group,
        options: group.options.sort((a, b) =>
          collator.compare(a.label, b.label),
        ),
      })),
  };
}
