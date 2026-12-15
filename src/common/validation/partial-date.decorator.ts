import { registerDecorator, type ValidationOptions } from 'class-validator';

/**
 * A clinical date the patient may only half remember (plans/04-clinical-history
 * §4): `YYYY`, `YYYY-MM` or `YYYY-MM-DD`. The migration's check constraints
 * accept the same shapes from 1900.
 */
export const PARTIAL_DATE_PATTERN = /^\d{4}(-\d{2}(-\d{2})?)?$/;

const EARLIEST_YEAR = 1900;
/** Clinics ahead of UTC (Manila is 8 hours ahead) are a day ahead in the evening. */
const DAY_MS = 24 * 60 * 60 * 1000;

interface PartialDateParts {
  year: number;
  month?: number;
  day?: number;
}

function splitPartialDate(value: string): PartialDateParts {
  const [year, month, day] = value.split('-').map(Number);
  return { year: year!, month, day };
}

/** A real date at its precision: month 1-12, and a day that exists in that month. */
export function isRealPartialDate(value: string): boolean {
  const { year, month, day } = splitPartialDate(value);
  if (month === undefined) return true;
  if (month < 1 || month > 12) return false;
  if (day === undefined) return true;
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
}

/**
 * Orders two partial dates at the coarser precision of the two: `2020` is
 * neither before nor after `2020-05` (0). Both are zero padded, so the text
 * itself sorts.
 */
export function comparePartialDates(first: string, second: string): number {
  const commonLength = Math.min(first.length, second.length);
  const firstPrefix = first.slice(0, commonLength);
  const secondPrefix = second.slice(0, commonLength);
  if (firstPrefix === secondPrefix) return 0;
  return firstPrefix < secondPrefix ? -1 : 1;
}

/** From 1900, and not after tomorrow in UTC, compared at the value's own precision. */
export function isPartialDateInRange(value: string, now: Date): boolean {
  const latestAllowed = new Date(now.getTime() + DAY_MS)
    .toISOString()
    .slice(0, 10);
  return (
    splitPartialDate(value).year >= EARLIEST_YEAR &&
    comparePartialDates(value, latestAllowed) <= 0
  );
}

const isWellFormed = (value: unknown): value is string =>
  typeof value === 'string' && PARTIAL_DATE_PATTERN.test(value);

/** A real date at its precision. The format itself is checked by `@Matches(PARTIAL_DATE_PATTERN)`, so a malformed value is not reported twice. */
export function IsPartialDate(options?: ValidationOptions): PropertyDecorator {
  return (target, propertyName) =>
    registerDecorator({
      name: 'isPartialDate',
      target: target.constructor,
      propertyName: String(propertyName),
      options,
      validator: {
        validate: (value: unknown) =>
          !isWellFormed(value) || isRealPartialDate(value),
      },
    });
}

/** From 1900 and not in the future; reported as OUT_OF_RANGE. Impossible dates are left to `@IsPartialDate`. */
export function IsPartialDateInRange(
  options?: ValidationOptions,
): PropertyDecorator {
  return (target, propertyName) =>
    registerDecorator({
      name: 'isPartialDateInRange',
      target: target.constructor,
      propertyName: String(propertyName),
      options,
      validator: {
        validate: (value: unknown) =>
          !isWellFormed(value) ||
          !isRealPartialDate(value) ||
          isPartialDateInRange(value, new Date()),
      },
    });
}
