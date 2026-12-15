import { validate } from 'class-validator';
import {
  comparePartialDates,
  IsPartialDate,
  IsPartialDateInRange,
  isPartialDateInRange,
  isRealPartialDate,
  PARTIAL_DATE_PATTERN,
} from './partial-date.decorator.js';

/** Tuesday 15 December 2026, 10:00 UTC. */
const NOW = new Date('2026-12-15T10:00:00.000Z');

describe('partial dates (plans/04-clinical-history §4)', () => {
  describe('the pattern', () => {
    it.each(['2020', '2020-05', '2020-05-31'])('accepts %s', (value) => {
      expect(PARTIAL_DATE_PATTERN.test(value)).toBe(true);
    });

    it.each([
      '20',
      '2020-5',
      '2020-05-1',
      '2020/05/01',
      '2020-05-01T00:00:00Z',
      '2020-05-01 ',
      'May 2020',
      '',
    ])('refuses %j', (value) => {
      expect(PARTIAL_DATE_PATTERN.test(value)).toBe(false);
    });
  });

  describe('a real date at each precision', () => {
    it.each(['2020', '2020-01', '2020-12', '2020-02-29', '2021-02-28'])(
      '%s is real',
      (value) => {
        expect(isRealPartialDate(value)).toBe(true);
      },
    );

    it.each(['2026-13', '2026-00', '2026-02-30', '2021-02-29', '2026-04-31'])(
      '%s is not',
      (value) => {
        expect(isRealPartialDate(value)).toBe(false);
      },
    );
  });

  describe('the range: from 1900, not in the future (one day of grace for clinics ahead of UTC)', () => {
    it.each(['1900', '1900-01', '1900-01-01', '2026', '2026-12', '2026-12-16'])(
      '%s is in range',
      (value) => {
        expect(isPartialDateInRange(value, NOW)).toBe(true);
      },
    );

    it.each(['1899', '1899-12-31', '2027', '2027-01', '2026-12-17'])(
      '%s is out of range',
      (value) => {
        expect(isPartialDateInRange(value, NOW)).toBe(false);
      },
    );
  });

  describe('comparison at the coarser precision of the two', () => {
    it.each([
      ['2020', '2020-05', 0],
      ['2020-05', '2020-05-31', 0],
      ['2019', '2020-05', -1],
      ['2020-06', '2020-05-31', 1],
      ['2020-05-01', '2020-05-02', -1],
      ['2021', '2020-12-31', 1],
    ] as const)('%s vs %s is %d', (first, second, expected) => {
      expect(comparePartialDates(first, second)).toBe(expected);
    });
  });

  describe('the decorators', () => {
    class Sample {
      @IsPartialDate()
      @IsPartialDateInRange()
      onset?: unknown;
    }
    const errorsOf = async (onset: unknown) => {
      const sample = Object.assign(new Sample(), { onset });
      const errors = await validate(sample);
      return Object.keys(errors[0]?.constraints ?? {});
    };

    it('passes a real date in range, and leaves other types and malformed text to the other rules', async () => {
      expect(await errorsOf('2020-05')).toEqual([]);
      expect(await errorsOf(undefined)).toEqual([]);
      expect(await errorsOf(42)).toEqual([]);
      expect(await errorsOf('May 2020')).toEqual([]);
    });

    it('reports an impossible date as isPartialDate only', async () => {
      expect(await errorsOf('2026-02-30')).toEqual(['isPartialDate']);
    });

    it('reports a date out of range as isPartialDateInRange', async () => {
      expect(await errorsOf('1899')).toEqual(['isPartialDateInRange']);
      expect(await errorsOf('2999-01-01')).toEqual(['isPartialDateInRange']);
    });
  });
});
