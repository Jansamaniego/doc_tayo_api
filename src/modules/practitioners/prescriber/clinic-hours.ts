const WEEKDAY_NAMES = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const MINUTES_PER_DAY = 1_440;
/** Three or more consecutive days are shortened to a range (`Mon–Fri`). */
const SHORTEST_RUN_WRITTEN_AS_RANGE = 3;

/** One block of a weekly schedule: ISO weekday (1 = Monday), minutes of the day. */
export interface ClinicHoursBlock {
  weekday: number;
  startMinute: number;
  endMinute: number;
}

/** `540` becomes `9:00 AM`; the end of the day (1440) is midnight, `12:00 AM`. */
function formatTwelveHourTime(minuteOfDay: number): string {
  const minuteOfClock = minuteOfDay % MINUTES_PER_DAY;
  const hour24 = Math.floor(minuteOfClock / 60);
  const minute = String(minuteOfClock % 60).padStart(2, '0');
  const hour12 = hour24 % 12 === 0 ? 12 : hour24 % 12;
  return `${hour12}:${minute} ${hour24 < 12 ? 'AM' : 'PM'}`;
}

/** `[1, 2, 3, 4, 5]` becomes `Mon–Fri`; `[1, 3, 5]` becomes `Mon, Wed, Fri`. */
function formatWeekdays(sortedWeekdays: number[]): string {
  const runs: number[][] = [];
  for (const weekday of sortedWeekdays) {
    const currentRun = runs.at(-1);
    if (currentRun && currentRun.at(-1) === weekday - 1)
      currentRun.push(weekday);
    else runs.push([weekday]);
  }
  return runs
    .flatMap((run) =>
      run.length >= SHORTEST_RUN_WRITTEN_AS_RANGE
        ? [`${WEEKDAY_NAMES[run[0]! - 1]}–${WEEKDAY_NAMES[run.at(-1)! - 1]}`]
        : run.map((weekday) => WEEKDAY_NAMES[weekday - 1]!),
    )
    .join(', ');
}

/**
 * The doctor's hours at one branch, as printed on a prescription header
 * (plans/04-prescriptions P7): days with the same hours share a line, lines in
 * weekday order, e.g. `Mon–Fri 9:00 AM–12:00 PM, 1:00 PM–5:00 PM`.
 */
export function formatClinicHoursLines(blocks: ClinicHoursBlock[]): string[] {
  const hoursByWeekday = new Map<number, string>();
  for (let weekday = 1; weekday <= 7; weekday++) {
    const dayBlocks = blocks
      .filter((block) => block.weekday === weekday)
      .sort((first, second) => first.startMinute - second.startMinute);
    if (dayBlocks.length === 0) continue;
    hoursByWeekday.set(
      weekday,
      dayBlocks
        .map(
          (block) =>
            `${formatTwelveHourTime(block.startMinute)}–${formatTwelveHourTime(block.endMinute)}`,
        )
        .join(', '),
    );
  }
  const weekdaysByHours = new Map<string, number[]>();
  for (const [weekday, hours] of hoursByWeekday) {
    weekdaysByHours.set(hours, [
      ...(weekdaysByHours.get(hours) ?? []),
      weekday,
    ]);
  }
  return [...weekdaysByHours].map(
    ([hours, weekdays]) => `${formatWeekdays(weekdays)} ${hours}`,
  );
}
