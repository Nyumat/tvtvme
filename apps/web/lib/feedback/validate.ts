import { createHash } from "node:crypto";
import type {
  FeedbackAuthor,
  FeedbackSort,
  FeedbackVote,
} from "@/lib/feedback/types";

export const FEATURE_TITLE_MIN = 4;
export const FEATURE_TITLE_MAX = 80;
export const FEATURE_BODY_MAX = 400;
export const FEATURE_POSTS_PER_VOTER_PER_DAY = 5;
export const FEATURE_POSTS_PER_IP_PER_DAY = 8;
export const FEATURE_LIST_LIMIT = 100;

const VOTER_TOKEN_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type FeatureDraft = {
  title: string;
  body: string | null;
};

export function isVoterToken(value: string): boolean {
  return VOTER_TOKEN_RE.test(value);
}

export function parseFeatureSort(
  value: string | string[] | undefined,
): FeedbackSort {
  const raw = Array.isArray(value) ? value[0] : value;
  return raw === "new" ? "new" : "top";
}

export function requestIp(headerList: Headers): string | null {
  const forwarded = headerList.get("x-forwarded-for");
  const first = forwarded?.split(",")[0]?.trim();
  if (first) {
    return first;
  }
  const real = headerList.get("x-real-ip")?.trim();
  return real || null;
}

export function hashRateKey(value: string, secret: string): string {
  return createHash("sha256")
    .update(`${secret}\0${value}`)
    .digest("hex")
    .slice(0, 32);
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function stripControls(value: string, keepNewline: boolean): string {
  let out = "";
  for (const char of value) {
    const code = char.codePointAt(0) ?? 0;
    const isControl = code < 32 || code === 127;
    if (!isControl) {
      out += char;
      continue;
    }
    if (code === 10 && keepNewline) {
      out += "\n";
    } else if (!keepNewline) {
      out += " ";
    }
  }
  return out;
}

function cleanLine(value: string): string {
  return stripControls(value, false).replace(/\s+/g, " ").trim();
}

export function compactFeatureText(value: string): string {
  return value.replace(/\s+/g, " ").trim();
}

const FEEDBACK_MODERATOR_EMAIL = "nyumat18@gmail.com";

export function isFeedbackModerator(email: string | null | undefined): boolean {
  return email?.trim().toLowerCase() === FEEDBACK_MODERATOR_EMAIL;
}

export function nextFeatureVote(
  current: FeedbackVote,
  choice: Exclude<FeedbackVote, null>,
): FeedbackVote {
  return current === choice ? null : choice;
}

export function featureVoteDelta(
  current: FeedbackVote,
  next: FeedbackVote,
): number {
  const value = (vote: FeedbackVote) =>
    vote === "up" ? 1 : vote === "down" ? -1 : 0;
  return value(next) - value(current);
}

function cleanBody(value: string): string {
  return compactFeatureText(stripControls(value, false));
}

export function hiddenAuthor(
  user:
    | {
        id?: string | null;
        name?: string | null;
        email?: string | null;
        image?: string | null;
      }
    | null
    | undefined,
): FeedbackAuthor | null {
  const userId = cleanLine(asText(user?.id));
  if (!userId) {
    return null;
  }
  const name = cleanLine(asText(user?.name));
  const email = cleanLine(asText(user?.email));
  const image = cleanLine(asText(user?.image));
  return {
    userId,
    name: name.length > 0 ? name : null,
    email: email.length > 0 ? email : null,
    image: image.length > 0 ? image : null,
  };
}

export function parseFeatureDraft(input: {
  title: unknown;
  body: unknown;
  website: unknown;
}):
  | { ok: true; ignored: true }
  | { ok: true; ignored: false; draft: FeatureDraft }
  | { ok: false; error: string } {
  if (cleanLine(asText(input.website)).length > 0) {
    return { ok: true, ignored: true };
  }

  const title = cleanLine(asText(input.title));
  if (title.length < FEATURE_TITLE_MIN) {
    return { ok: false, error: "Title needs at least 4 characters." };
  }
  if (title.length > FEATURE_TITLE_MAX) {
    return { ok: false, error: "Title is too long." };
  }

  const bodyText = cleanBody(asText(input.body));
  if (bodyText.length > FEATURE_BODY_MAX) {
    return { ok: false, error: "Details are too long." };
  }

  return {
    ok: true,
    ignored: false,
    draft: {
      title,
      body: bodyText.length > 0 ? bodyText : null,
    },
  };
}

export function featureAgeLabel(createdAt: Date, now: Date): string {
  const delta = Math.max(0, now.getTime() - createdAt.getTime());
  const minutes = Math.floor(delta / 60_000);
  if (minutes < 1) {
    return "now";
  }
  if (minutes < 60) {
    return `${minutes}m`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    return `${hours}h`;
  }
  const days = Math.floor(hours / 24);
  if (days < 30) {
    return `${days}d`;
  }
  return createdAt.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}
