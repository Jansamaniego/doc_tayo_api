import { DomainError } from '../../../common/errors/domain-error.js';
import { getAppointmentRangeInterval } from './appointment-date-range.js';

const NOW = new Date('2026-12-06T17:00:00Z'); // 7 December, 01:00 in Manila

const interval = (
  query: { date?: string; from?: string; to?: string },
  timeZone = 'Asia/Manila',
) => {
  const { startsAt, endsAt } = getAppointmentRangeInterval({
    ...query,
    timeZone,
    now: NOW,
  });
  return [startsAt.toISOString(), endsAt.toISOString()];
};

const refusal = (query: { date?: string; from?: string; to?: string }) => {
  try {
    interval(query);
  } catch (error) {
    expect(error).toBeInstanceOf(DomainError);
    expect((error as DomainError).code).toBe('VALIDATION_FAILED');
    return (error as DomainError).options.details!.map(({ field, code }) => ({
      field,
      code,
    }));
  }
  throw new Error('Nothing was thrown.');
};

describe('getAppointmentRangeInterval (plans/04-appointments §5.1)', () => {
  it('is one local day for a date', () => {
    expect(interval({ date: '2026-12-10' })).toEqual([
      '2026-12-09T16:00:00.000Z',
      '2026-12-10T16:00:00.000Z',
    ]);
  });

  it('is today in the zone, not in UTC, when nothing is given', () => {
    expect(interval({})).toEqual([
      '2026-12-06T16:00:00.000Z',
      '2026-12-07T16:00:00.000Z',
    ]);
  });

  it('includes both ends of a range, and from may equal to', () => {
    expect(interval({ from: '2026-12-07', to: '2026-12-13' })).toEqual([
      '2026-12-06T16:00:00.000Z',
      '2026-12-13T16:00:00.000Z',
    ]);
    expect(interval({ from: '2026-12-07', to: '2026-12-07' })).toEqual(
      interval({ date: '2026-12-07' }),
    );
  });

  it('keeps local midnights across a daylight-saving change', () => {
    expect(
      interval({ from: '2026-03-07', to: '2026-03-09' }, 'America/New_York'),
    ).toEqual(['2026-03-07T05:00:00.000Z', '2026-03-10T04:00:00.000Z']);
  });

  it('allows 31 days and refuses 32', () => {
    expect(() =>
      interval({ from: '2026-12-01', to: '2026-12-31' }),
    ).not.toThrow();
    expect(refusal({ from: '2026-12-01', to: '2027-01-01' })).toEqual([
      { field: 'to', code: 'OUT_OF_RANGE' },
    ]);
  });

  it.each([
    [
      'to before from',
      { from: '2026-12-07', to: '2026-12-06' },
      { field: 'to', code: 'INVALID_VALUE' },
    ],
    [
      'from without to',
      { from: '2026-12-07' },
      { field: 'to', code: 'REQUIRED' },
    ],
    [
      'to without from',
      { to: '2026-12-07' },
      { field: 'from', code: 'REQUIRED' },
    ],
    [
      'a date together with a range',
      { date: '2026-12-07', from: '2026-12-07', to: '2026-12-08' },
      { field: 'date', code: 'INVALID_VALUE' },
    ],
    [
      'a date together with only to',
      { date: '2026-12-07', to: '2026-12-08' },
      { field: 'date', code: 'INVALID_VALUE' },
    ],
  ])('refuses %s', (_label, query, detail) => {
    expect(refusal(query)).toEqual([detail]);
  });
});
