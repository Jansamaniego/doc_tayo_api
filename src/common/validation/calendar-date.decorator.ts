import { registerDecorator, type ValidationOptions } from 'class-validator';

const CALENDAR_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DAY_MS = 24 * 60 * 60 * 1000;

/** `YYYY-MM-DD` as a real calendar date (`2020-02-30` is not one); `undefined` when it is not. */
function parseCalendarDate(value: string): Date | undefined {
  const parts = CALENDAR_DATE.exec(value);
  if (!parts) return undefined;
  const [year, month, day] = [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
  ];
  const date = new Date(0);
  date.setUTCFullYear(year, month - 1, day);
  return date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
    ? date
    : undefined;
}

/** A real calendar date. The format itself is checked by `@Matches`, so a malformed value is not reported twice. */
export function IsCalendarDate(options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isCalendarDate',
      target: target.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) =>
          typeof value !== 'string' ||
          !CALENDAR_DATE.test(value) ||
          parseCalendarDate(value) !== undefined,
      },
    });
}

/**
 * A plausible date of birth: not before 1900 and not after tomorrow in UTC.
 * The extra day is for clinics ahead of UTC (Manila is 8 hours ahead, so a baby
 * born this evening has tomorrow's date in UTC). Reported as OUT_OF_RANGE.
 */
export function IsBirthDateInRange(options?: ValidationOptions) {
  return (target: object, propertyName: string) =>
    registerDecorator({
      name: 'isBirthDateInRange',
      target: target.constructor,
      propertyName,
      options,
      validator: {
        validate: (value: unknown) => {
          if (typeof value !== 'string') return true;
          const date = parseCalendarDate(value);
          if (!date) return true; // malformed or impossible: reported by the other rules
          return (
            date.getTime() >= Date.UTC(1900, 0, 1) &&
            date.getTime() <= Date.now() + DAY_MS
          );
        },
      },
    });
}
