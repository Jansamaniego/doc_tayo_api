import { DomainError } from '../../../common/errors/domain-error.js';
import {
  FIELD_ERROR_CODES,
  type FieldErrorCode,
} from '../../../common/errors/error-codes.js';
import {
  type BranchDayInterval,
  getBranchDate,
  getBranchDayInterval,
} from '../../../common/time/branch-day.js';

export const MAX_RANGE_DAYS = 31;
const MILLISECONDS_PER_DAY = 24 * 60 * 60 * 1000;

function rejectRange(field: string, code: FieldErrorCode): never {
  throw new DomainError('VALIDATION_FAILED', {
    details: [{ field, code, message: FIELD_ERROR_CODES[code] }],
  });
}

/**
 * The UTC interval a list asks for: one day (`date`, today when nothing is
 * given) or whole days `from` to `to` inclusive, all in the branch's zone. The
 * dates are already validated as real calendar dates.
 */
export function getAppointmentRangeInterval({
  date,
  from,
  to,
  timeZone,
  now,
}: {
  date?: string;
  from?: string;
  to?: string;
  timeZone: string;
  now: Date;
}): BranchDayInterval {
  if (from === undefined && to === undefined) {
    return getBranchDayInterval({
      date: date ?? getBranchDate({ instant: now, timeZone }),
      timeZone,
    });
  }
  if (date !== undefined) rejectRange('date', 'INVALID_VALUE');
  if (from === undefined) rejectRange('from', 'REQUIRED');
  if (to === undefined) rejectRange('to', 'REQUIRED');
  // Plain calendar dates parse as UTC midnight, so the difference is whole days.
  const dayCount =
    (Date.parse(to) - Date.parse(from)) / MILLISECONDS_PER_DAY + 1;
  if (dayCount < 1) rejectRange('to', 'INVALID_VALUE');
  if (dayCount > MAX_RANGE_DAYS) rejectRange('to', 'OUT_OF_RANGE');
  return {
    startsAt: getBranchDayInterval({ date: from, timeZone }).startsAt,
    endsAt: getBranchDayInterval({ date: to, timeZone }).endsAt,
  };
}
