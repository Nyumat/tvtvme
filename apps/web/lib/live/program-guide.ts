import type { LiveChannel, LiveProgram } from "@/lib/live/types";

export const HALF_HOUR_MS = 30 * 60_000;
export const GUIDE_WINDOW_MS = 2 * 60 * 60_000;
export const GUIDE_HORIZON_MS = 24 * 60 * 60_000;

export const getProgramPosition = (
  program: LiveProgram,
  start: number,
  end: number,
) => {
  const since = Date.parse(program.startsAt);
  const till = Date.parse(program.endsAt);
  if (
    !Number.isFinite(since) ||
    !Number.isFinite(till) ||
    till <= since ||
    till <= start ||
    since >= end ||
    end <= start
  )
    return null;
  return {
    left: ((Math.max(start, since) - start) / (end - start)) * 100,
    width:
      ((Math.min(end, till) - Math.max(start, since)) / (end - start)) * 100,
  };
};

export const isProgramOnNow = (program: LiveProgram, now: number) =>
  Date.parse(program.startsAt) <= now && now < Date.parse(program.endsAt);

const programRank = (program: LiveProgram) => {
  const span = Date.parse(program.endsAt) - Date.parse(program.startsAt);
  return (
    (program.episodeTitle ? 1_000_000_000_000 : 0) +
    (program.description ? 1_000_000_000 : 0) +
    (Number.isFinite(span) && span > 0 ? span : 0)
  );
};

// XMLTV often repeats a programme with the same channel and start. The guide
// key is that pair, so the second copy has to be dropped before render.
export const dedupeLivePrograms = (programs: readonly LiveProgram[]) => {
  const byId = new Map<string, LiveProgram>();

  for (const program of programs) {
    const current = byId.get(program.id);

    if (!current || programRank(program) > programRank(current)) {
      byId.set(program.id, program);
    }
  }

  if (byId.size === programs.length) {
    return programs;
  }

  return [...byId.values()].sort((left, right) =>
    left.startsAt.localeCompare(right.startsAt),
  );
};

const scheduleOverlapsWindow = (
  channel: LiveChannel,
  start: number,
  end: number,
) =>
  (channel.programs ?? []).some(
    (program) => getProgramPosition(program, start, end) !== null,
  );

export const sortListedScheduleFirst = (
  channels: LiveChannel[],
  start: number,
  end: number,
) =>
  channels
    .map((channel, index) => ({
      channel,
      index,
      listed: scheduleOverlapsWindow(channel, start, end),
    }))
    .sort((left, right) => {
      if (left.listed !== right.listed) {
        return left.listed ? -1 : 1;
      }

      return left.index - right.index;
    })
    .map((entry) => entry.channel);
