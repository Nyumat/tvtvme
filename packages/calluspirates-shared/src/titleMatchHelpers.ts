export function isLikelyMultiMoviePack(nameBlob: string): boolean {
  const n = nameBlob.toLowerCase();
  if (
    /\b(trilogy|duology|quadrilogy|collection|anthology|complete\s*(?:series|collection|saga|set)?|box\s*set|movie\s*pack|film\s*pack|marathon|pack)\b/.test(
      n,
    )
  ) {
    return true;
  }
  const years = n.match(/\b(19\d{2}|20\d{2})\b/g) ?? [];
  return new Set(years).size >= 2;
}

const BONUS_DIR_RE =
  /(?:^|\/)(?:samples?|trailers?|proofs?|featurettes?|extras?)(?:\/|$)/i;
const BONUS_BASENAME_RE =
  /^(?:sample|trailer|teaser|proof|featurette)\.[a-z0-9]{2,4}$/i;
const BONUS_INNER_TAG_RE =
  /(?:[._\-\s])(?:sample|teaser|featurette|proof|preview)(?:[._\-\s]|$)/i;
const BONUS_TRAILER_TAG_RE = /(?:[._\-\s])trailer(?:[._\-\s]|$)/i;
const BONUS_EPISODE_EXTRA_RE =
  /\b(?:ncop|nced|nop|clean\s*(?:op|ed|opening|ending)|creditless|typography|bdmenu|bd\s*menu|prologue|recap\s*movie)\b|\[(?:nc)?(?:op|ed)\b|\b(?:op|ed)\s*\d{1,2}\b/i;

function normalizePlaybackName(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Scene samples, trailers, and episode extras are not the feature. */
export function isBonusPlaybackName(nameBlob: string): boolean {
  const raw = nameBlob.trim();
  if (!raw) return false;

  const path = raw.replace(/\\/g, "/");
  if (BONUS_DIR_RE.test(path)) return true;

  const base = path.split("/").pop() ?? path;
  if (BONUS_BASENAME_RE.test(base)) return true;

  const tags = base.replace(/\.[a-z0-9]{2,4}$/i, "");
  if (BONUS_INNER_TAG_RE.test(tags) || BONUS_TRAILER_TAG_RE.test(tags)) {
    return true;
  }

  return BONUS_EPISODE_EXTRA_RE.test(normalizePlaybackName(raw));
}
