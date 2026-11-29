import { DomainError } from '../errors/domain-error.js';
import { getBranchDate, getBranchDayInterval } from './branch-day.js';

const iso = ({ startsAt, endsAt }: { startsAt: Date; endsAt: Date }) => [
  startsAt.toISOString(),
  endsAt.toISOString(),
];
const hoursIn = ({ startsAt, endsAt }: { startsAt: Date; endsAt: Date }) =>
  (endsAt.getTime() - startsAt.getTime()) / 3_600_000;

describe('getBranchDayInterval (plans/04 §7.3)', () => {
  it('Asia/Manila: local midnight to the next local midnight, as UTC instants', () => {
    const day = getBranchDayInterval({
      date: '2026-12-01',
      timeZone: 'Asia/Manila',
    });
    expect(iso(day)).toEqual([
      '2026-11-30T16:00:00.000Z',
      '2026-12-01T16:00:00.000Z',
    ]);
    expect(hoursIn(day)).toBe(24);
  });

  it('UTC is the identity', () => {
    expect(
      iso(getBranchDayInterval({ date: '2026-12-01', timeZone: 'UTC' })),
    ).toEqual(['2026-12-01T00:00:00.000Z', '2026-12-02T00:00:00.000Z']);
  });

  describe('daylight saving', () => {
    it('the spring-forward day is 23 hours long (America/New_York, 2026-03-08)', () => {
      const day = getBranchDayInterval({
        date: '2026-03-08',
        timeZone: 'America/New_York',
      });
      expect(iso(day)).toEqual([
        '2026-03-08T05:00:00.000Z',
        '2026-03-09T04:00:00.000Z',
      ]);
      expect(hoursIn(day)).toBe(23);
    });

    it('the fall-back day is 25 hours long (America/New_York, 2026-11-01)', () => {
      const day = getBranchDayInterval({
        date: '2026-11-01',
        timeZone: 'America/New_York',
      });
      expect(iso(day)).toEqual([
        '2026-11-01T04:00:00.000Z',
        '2026-11-02T05:00:00.000Z',
      ]);
      expect(hoursIn(day)).toBe(25);
    });

    it('a half-hour shift gives a 24.5 hour day (Australia/Lord_Howe, 2026-04-05)', () => {
      const day = getBranchDayInterval({
        date: '2026-04-05',
        timeZone: 'Australia/Lord_Howe',
      });
      expect(iso(day)).toEqual([
        '2026-04-04T13:00:00.000Z',
        '2026-04-05T13:30:00.000Z',
      ]);
      expect(hoursIn(day)).toBe(24.5);
    });
  });

  it('consecutive days are contiguous and never overlap (half-open intervals), across a change-over', () => {
    const dates = ['2026-03-07', '2026-03-08', '2026-03-09'];
    const days = dates.map((date) =>
      getBranchDayInterval({ date, timeZone: 'America/New_York' }),
    );
    expect(days[0]!.endsAt.getTime()).toBe(days[1]!.startsAt.getTime());
    expect(days[1]!.endsAt.getTime()).toBe(days[2]!.startsAt.getTime());
  });

  it('rolls over month and year ends', () => {
    expect(
      iso(
        getBranchDayInterval({ date: '2026-12-31', timeZone: 'Asia/Manila' }),
      ),
    ).toEqual(['2026-12-30T16:00:00.000Z', '2026-12-31T16:00:00.000Z']);
    expect(
      iso(getBranchDayInterval({ date: '2026-01-31', timeZone: 'UTC' })),
    ).toEqual(['2026-01-31T00:00:00.000Z', '2026-02-01T00:00:00.000Z']);
  });

  it('accepts a real leap day and refuses a fake one', () => {
    expect(
      iso(getBranchDayInterval({ date: '2028-02-29', timeZone: 'UTC' })),
    ).toEqual(['2028-02-29T00:00:00.000Z', '2028-03-01T00:00:00.000Z']);
    expect(() =>
      getBranchDayInterval({ date: '2026-02-29', timeZone: 'UTC' }),
    ).toThrow(DomainError);
  });

  describe('invalid date', () => {
    const fieldErrorOf = (date: string) => {
      try {
        getBranchDayInterval({ date, timeZone: 'Asia/Manila' });
      } catch (error) {
        expect(error).toBeInstanceOf(DomainError);
        const domainError = error as DomainError;
        expect(domainError.code).toBe('VALIDATION_FAILED');
        return domainError.options.details;
      }
      throw new Error(`"${date}" was accepted`);
    };

    it.each([
      '',
      '2026-1-5',
      '12/01/2026',
      '2026-12-01T00:00:00Z',
      ' 2026-12-01',
      '2026-12-01 ',
      '20261201',
      'tomorrow',
    ])('refuses the malformed value %j as INVALID_FORMAT', (date) => {
      expect(fieldErrorOf(date)).toEqual([
        expect.objectContaining({ field: 'date', code: 'INVALID_FORMAT' }),
      ]);
    });

    it.each([
      '2026-02-30',
      '2026-04-31',
      '2026-13-01',
      '2026-00-10',
      '2026-12-00',
    ])('refuses the impossible date %s instead of rolling it over', (date) => {
      expect(fieldErrorOf(date)).toEqual([
        expect.objectContaining({ field: 'date', code: 'INVALID_VALUE' }),
      ]);
    });
  });

  describe('invalid time zone (stored configuration, not user input)', () => {
    it.each(['Not/AZone', 'PST', '+08:00', ''])(
      'throws a RangeError, not a validation error, for %j',
      (timeZone) => {
        expect(() =>
          getBranchDayInterval({ date: '2026-12-01', timeZone }),
        ).toThrow(RangeError);
      },
    );
  });
});

describe('getBranchDate', () => {
  it.each([
    ['Asia/Manila', '2026-12-06T15:59:59Z', '2026-12-06'],
    ['Asia/Manila', '2026-12-06T16:00:00Z', '2026-12-07'],
    ['America/New_York', '2026-01-01T04:59:59Z', '2025-12-31'],
    ['UTC', '2026-12-07T00:00:00Z', '2026-12-07'],
  ])('in %s, %s is on %s', (timeZone, instant, date) => {
    expect(getBranchDate({ instant: new Date(instant), timeZone })).toBe(date);
  });

  it('refuses an invalid zone', () => {
    expect(() =>
      getBranchDate({ instant: new Date(), timeZone: 'Nowhere/City' }),
    ).toThrow(RangeError);
  });
});
