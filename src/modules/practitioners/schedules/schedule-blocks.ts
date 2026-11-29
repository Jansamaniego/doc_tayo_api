import { TZDate } from '@date-fns/tz';
import { getBranchDayInterval } from '../../../common/time/branch-day.js';

/** One block of a week, in minutes of the day (0-1440) of the branch's wall clock. */
export interface ScheduleBlock {
  /** ISO weekday: 1 = Monday ... 7 = Sunday. */
  weekday: number;
  startMinute: number;
  endMinute: number;
}

export interface TimeInterval {
  startsAt: Date;
  endsAt: Date;
}

/** `HH:mm` (already validated, `24:00` included) to minutes of the day. */
export function parseClockTime(clockTime: string): number {
  const [hours, minutes] = clockTime.split(':').map(Number);
  return hours! * 60 + minutes!;
}

export function formatClockTime(minuteOfDay: number): string {
  const hours = String(Math.floor(minuteOfDay / 60)).padStart(2, '0');
  const minutes = String(minuteOfDay % 60).padStart(2, '0');
  return `${hours}:${minutes}`;
}

/**
 * The first block that cannot be saved: one that does not end after it starts,
 * or one that overlaps an earlier block of the same weekday (nobody is in two
 * places at once, so the branch does not matter). Back-to-back is fine.
 */
export function findScheduleBlockProblem(
  blocks: ScheduleBlock[],
): { index: number; field: 'startsAt' | 'endsAt' } | undefined {
  for (const [index, block] of blocks.entries()) {
    if (block.endMinute <= block.startMinute) {
      return { index, field: 'endsAt' };
    }
    const overlapsEarlierBlock = blocks
      .slice(0, index)
      .some(
        (earlier) =>
          earlier.weekday === block.weekday &&
          block.startMinute < earlier.endMinute &&
          earlier.startMinute < block.endMinute,
      );
    if (overlapsEarlierBlock) return { index, field: 'startsAt' };
  }
  return undefined;
}

/**
 * The parts of `intervals` (in time order) that no busy interval covers.
 * Intervals are half-open, so back-to-back leaves no gap and takes nothing away.
 */
export function subtractIntervals({
  intervals,
  busyIntervals,
}: {
  intervals: TimeInterval[];
  busyIntervals: TimeInterval[];
}): TimeInterval[] {
  const busyInOrder = [...busyIntervals].sort(
    (a, b) => a.startsAt.getTime() - b.startsAt.getTime(),
  );
  return intervals.flatMap((interval) => {
    const freeParts: TimeInterval[] = [];
    let freeFrom = interval.startsAt;
    for (const busy of busyInOrder) {
      if (busy.endsAt <= freeFrom || busy.startsAt >= interval.endsAt) continue;
      if (busy.startsAt > freeFrom) {
        freeParts.push({ startsAt: freeFrom, endsAt: busy.startsAt });
      }
      freeFrom = busy.endsAt;
    }
    if (freeFrom < interval.endsAt) {
      freeParts.push({ startsAt: freeFrom, endsAt: interval.endsAt });
    }
    return freeParts;
  });
}

/**
 * The scheduled hours of one calendar date in a branch's time zone, as UTC
 * instants in time order, back-to-back blocks merged. Wall-clock hours are kept
 * across daylight-saving changes; hours that do not exist that day disappear.
 */
export function getScheduleIntervals({
  date,
  timeZone,
  blocks,
}: {
  /** `YYYY-MM-DD`. */
  date: string;
  timeZone: string;
  blocks: ScheduleBlock[];
}): TimeInterval[] {
  getBranchDayInterval({ date, timeZone }); // refuses an impossible date
  const [year, month, day] = date.split('-').map(Number) as [
    number,
    number,
    number,
  ];
  const isoWeekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay() || 7;

  const mergedBlocks: ScheduleBlock[] = [];
  for (const block of blocks
    .filter((candidate) => candidate.weekday === isoWeekday)
    .sort((a, b) => a.startMinute - b.startMinute)) {
    const previous = mergedBlocks.at(-1);
    if (previous && block.startMinute <= previous.endMinute) {
      previous.endMinute = Math.max(previous.endMinute, block.endMinute);
    } else {
      mergedBlocks.push({ ...block });
    }
  }

  const toInstant = (minuteOfDay: number) =>
    new Date(
      new TZDate(
        year,
        month - 1,
        day,
        Math.floor(minuteOfDay / 60),
        minuteOfDay % 60,
        0,
        timeZone,
      ).getTime(),
    );
  return mergedBlocks
    .map((block) => ({
      startsAt: toInstant(block.startMinute),
      endsAt: toInstant(block.endMinute),
    }))
    .filter((interval) => interval.endsAt > interval.startsAt);
}
