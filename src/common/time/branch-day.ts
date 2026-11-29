import { TZDate } from '@date-fns/tz';
import { DomainError } from '../errors/domain-error.js';
import {
  FIELD_ERROR_CODES,
  type FieldErrorCode,
} from '../errors/error-codes.js';
import { isValidTimeZone } from '../validation/timezone.js';

const CALENDAR_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A day in a branch's time zone as UTC instants: `startsAt <= instant < endsAt`. */
export interface BranchDayInterval {
  startsAt: Date;
  endsAt: Date;
}

function rejectDate(code: FieldErrorCode): never {
  throw new DomainError('VALIDATION_FAILED', {
    details: [{ field: 'date', code, message: FIELD_ERROR_CODES[code] }],
  });
}

/** The calendar date (`YYYY-MM-DD`) an instant falls on in a time zone. */
export function getBranchDate({
  instant,
  timeZone,
}: {
  instant: Date;
  timeZone: string;
}): string {
  if (!isValidTimeZone(timeZone)) {
    throw new RangeError('The time zone is not a valid IANA zone name.');
  }
  const local = new TZDate(instant.getTime(), timeZone);
  const month = String(local.getMonth() + 1).padStart(2, '0');
  const day = String(local.getDate()).padStart(2, '0');
  return `${local.getFullYear()}-${month}-${day}`;
}

/**
 * "Today" and "this day" mean the branch's own calendar day, not UTC's. The
 * interval runs from local midnight to the next local midnight, so a day is 23
 * or 25 hours long where daylight saving changes, and consecutive days never
 * overlap or leave a gap (plans/04 §7.3).
 *
 * `date` is user input (`YYYY-MM-DD`) and must be a real calendar date:
 * `2026-02-30` is refused instead of silently becoming 2 March. `timeZone` comes
 * from stored branch or clinic settings, validated when saved, so an invalid
 * one is a programming error (a `RangeError`), not a validation failure.
 */
export function getBranchDayInterval({
  date,
  timeZone,
}: {
  date: string;
  timeZone: string;
}): BranchDayInterval {
  if (!isValidTimeZone(timeZone)) {
    throw new RangeError('The time zone is not a valid IANA zone name.');
  }
  const parts = CALENDAR_DATE_PATTERN.exec(date);
  if (!parts) return rejectDate('INVALID_FORMAT');
  const [year, month, day] = [
    Number(parts[1]),
    Number(parts[2]),
    Number(parts[3]),
  ];

  const calendarCheck = new Date(0);
  calendarCheck.setUTCFullYear(year, month - 1, day);
  const isRealDate =
    calendarCheck.getUTCFullYear() === year &&
    calendarCheck.getUTCMonth() === month - 1 &&
    calendarCheck.getUTCDate() === day;
  if (!isRealDate) return rejectDate('INVALID_VALUE');

  // The month is 0-based; a day past the end of the month rolls into the next one.
  const startsAt = new TZDate(year, month - 1, day, 0, 0, 0, timeZone);
  const endsAt = new TZDate(year, month - 1, day + 1, 0, 0, 0, timeZone);
  return {
    startsAt: new Date(startsAt.getTime()),
    endsAt: new Date(endsAt.getTime()),
  };
}
