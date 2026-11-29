import {
  findScheduleBlockProblem,
  formatClockTime,
  getScheduleIntervals,
  parseClockTime,
  subtractIntervals,
} from './schedule-blocks.js';

const block = (weekday: number, from: string, to: string) => ({
  weekday,
  startMinute: parseClockTime(from),
  endMinute: parseClockTime(to),
});

describe('clock times', () => {
  it.each([
    ['00:00', 0],
    ['09:30', 570],
    ['23:59', 1439],
    ['24:00', 1440],
  ])('%s is minute %i, and back', (text, minute) => {
    expect(parseClockTime(text)).toBe(minute);
    expect(formatClockTime(minute)).toBe(text);
  });
});

describe('findScheduleBlockProblem (plans/04 §6.2)', () => {
  it('accepts an empty week, back-to-back blocks and the same hours on different days', () => {
    expect(findScheduleBlockProblem([])).toBeUndefined();
    expect(
      findScheduleBlockProblem([
        block(1, '09:00', '12:00'),
        block(1, '12:00', '17:00'),
        block(2, '09:00', '12:00'),
        block(7, '00:00', '24:00'),
      ]),
    ).toBeUndefined();
  });

  it.each([
    ['ends before it starts', '12:00', '09:00'],
    ['has no length', '09:00', '09:00'],
  ])('refuses a block that %s, pointing at its end', (_label, from, to) => {
    expect(
      findScheduleBlockProblem([
        block(1, '08:00', '09:00'),
        block(2, from, to),
      ]),
    ).toEqual({ index: 1, field: 'endsAt' });
  });

  it.each([
    ['partly overlaps', '11:00', '13:00'],
    ['is inside', '10:00', '11:00'],
    ['contains', '08:00', '13:00'],
    ['repeats', '09:00', '12:00'],
  ])(
    'refuses a block that %s an earlier one on the same day, pointing at the later one',
    (_label, from, to) => {
      expect(
        findScheduleBlockProblem([
          block(1, '09:00', '12:00'),
          block(1, from, to),
        ]),
      ).toEqual({ index: 1, field: 'startsAt' });
    },
  );

  it('finds an overlap whatever order the blocks come in', () => {
    expect(
      findScheduleBlockProblem([
        block(1, '13:00', '17:00'),
        block(1, '09:00', '14:00'),
      ]),
    ).toEqual({ index: 1, field: 'startsAt' });
  });
});

describe('getScheduleIntervals: a date in the branch zone', () => {
  const iso = (intervals: { startsAt: Date; endsAt: Date }[]) =>
    intervals.map((i) => [i.startsAt.toISOString(), i.endsAt.toISOString()]);
  // 2026-12-07 is a Monday (ISO weekday 1), 2026-12-13 a Sunday (7).

  it('returns only that weekday, as UTC instants, in time order', () => {
    expect(
      iso(
        getScheduleIntervals({
          date: '2026-12-07',
          timeZone: 'Asia/Manila',
          blocks: [
            block(1, '13:00', '17:00'),
            block(2, '08:00', '09:00'),
            block(1, '09:00', '12:00'),
          ],
        }),
      ),
    ).toEqual([
      ['2026-12-07T01:00:00.000Z', '2026-12-07T04:00:00.000Z'],
      ['2026-12-07T05:00:00.000Z', '2026-12-07T09:00:00.000Z'],
    ]);
  });

  it('Sunday is weekday 7', () => {
    expect(
      getScheduleIntervals({
        date: '2026-12-13',
        timeZone: 'Asia/Manila',
        blocks: [block(7, '09:00', '10:00')],
      }),
    ).toHaveLength(1);
  });

  it('merges back-to-back blocks into one interval', () => {
    expect(
      iso(
        getScheduleIntervals({
          date: '2026-12-07',
          timeZone: 'UTC',
          blocks: [block(1, '09:00', '12:00'), block(1, '12:00', '15:00')],
        }),
      ),
    ).toEqual([['2026-12-07T09:00:00.000Z', '2026-12-07T15:00:00.000Z']]);
  });

  it('24:00 is the next local midnight', () => {
    expect(
      iso(
        getScheduleIntervals({
          date: '2026-12-07',
          timeZone: 'Asia/Manila',
          blocks: [block(1, '22:00', '24:00')],
        }),
      ),
    ).toEqual([['2026-12-07T14:00:00.000Z', '2026-12-07T16:00:00.000Z']]);
  });

  it('keeps wall-clock hours across a daylight-saving change (2026-03-08, New York)', () => {
    expect(
      iso(
        getScheduleIntervals({
          date: '2026-03-08',
          timeZone: 'America/New_York',
          blocks: [block(7, '09:00', '17:00')],
        }),
      ),
    ).toEqual([['2026-03-08T13:00:00.000Z', '2026-03-08T21:00:00.000Z']]);
  });

  it('drops a block that daylight saving leaves with no length', () => {
    // 02:00-03:00 does not exist on the spring-forward day.
    expect(
      getScheduleIntervals({
        date: '2026-03-08',
        timeZone: 'America/New_York',
        blocks: [block(7, '02:00', '03:00')],
      }),
    ).toEqual([]);
  });

  it('refuses an impossible date', () => {
    expect(() =>
      getScheduleIntervals({ date: '2026-02-30', timeZone: 'UTC', blocks: [] }),
    ).toThrow();
  });
});

describe('subtractIntervals: booked time leaves the working hours', () => {
  const at = (clockTime: string) => new Date(`2026-12-07T${clockTime}:00Z`);
  const span = (from: string, to: string) => ({
    startsAt: at(from),
    endsAt: at(to),
  });
  const hours = [span('09:00', '12:00'), span('13:00', '17:00')];
  const free = (...busy: [string, string][]) =>
    subtractIntervals({
      intervals: hours,
      busyIntervals: busy.map(([from, to]) => span(from, to)),
    });

  it('changes nothing when nothing is booked, or only outside the hours', () => {
    expect(free()).toEqual(hours);
    expect(free(['07:00', '09:00'], ['12:00', '13:00'])).toEqual(hours);
  });

  it('splits an interval around a booking inside it', () => {
    expect(free(['10:00', '10:30'])).toEqual([
      span('09:00', '10:00'),
      span('10:30', '12:00'),
      span('13:00', '17:00'),
    ]);
  });

  it('trims a booking that runs across the start or the end', () => {
    expect(free(['08:30', '09:30'], ['16:30', '18:00'])).toEqual([
      span('09:30', '12:00'),
      span('13:00', '16:30'),
    ]);
  });

  it('removes an interval that is wholly booked, and handles a booking across both', () => {
    expect(free(['09:00', '12:00'])).toEqual([span('13:00', '17:00')]);
    expect(free(['11:00', '14:00'])).toEqual([
      span('09:00', '11:00'),
      span('14:00', '17:00'),
    ]);
  });

  it('leaves no empty gap between back-to-back or unordered bookings', () => {
    expect(free(['10:00', '10:30'], ['09:00', '10:00'])).toEqual([
      span('10:30', '12:00'),
      span('13:00', '17:00'),
    ]);
  });
});
