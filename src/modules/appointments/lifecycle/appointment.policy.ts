import { DomainError } from '../../../common/errors/domain-error.js';
import type { FieldErrorCode } from '../../../common/errors/error-codes.js';
import { getBranchDate } from '../../../common/time/branch-day.js';
import type {
  AppointmentKind,
  AppointmentStatus,
} from '../../../generated/prisma/client.js';

export const MAX_APPOINTMENT_MINUTES = 8 * 60;
export const MAX_BOOKING_DAYS_AHEAD = 366;
const MILLISECONDS_PER_MINUTE = 60_000;
const MILLISECONDS_PER_DAY = 24 * 60 * MILLISECONDS_PER_MINUTE;

/**
 * Appointments that occupy the practitioner's time: exactly the rows the
 * `appointments_no_overlap` exclusion constraint covers, so keep them in step.
 */
export const SLOT_HOLDING_APPOINTMENT_FILTER = {
  kind: 'scheduled' as const,
  status: { in: ['scheduled', 'checked_in'] satisfies AppointmentStatus[] },
};

export type AppointmentTransition =
  /** `timeZone` is the branch's: check-in belongs to the appointment's own day there. */
  | { action: 'check_in'; now: Date; timeZone: string }
  | { action: 'cancel' }
  | { action: 'no_show'; now: Date }
  /** Only by signing the linked consultation (plans/04-encounters §7.3). */
  | { action: 'complete' };

/** The state machine of plans/04-appointments §6. */
export function assertTransitionAllowed({
  appointment,
  transition,
}: {
  appointment: { status: AppointmentStatus; startsAt: Date };
  transition: AppointmentTransition;
}): void {
  const { status, startsAt } = appointment;
  let isAllowed: boolean;
  switch (transition.action) {
    case 'check_in': {
      const { now, timeZone } = transition;
      isAllowed =
        status === 'scheduled' &&
        getBranchDate({ instant: now, timeZone }) ===
          getBranchDate({ instant: startsAt, timeZone });
      break;
    }
    case 'cancel':
      isAllowed = status === 'scheduled' || status === 'checked_in';
      break;
    case 'no_show':
      isAllowed = status === 'scheduled' && transition.now >= startsAt;
      break;
    case 'complete':
      isAllowed = status === 'checked_in';
      break;
  }
  if (!isAllowed) throw new DomainError('CONFLICT');
}

/** Only a booked appointment that has not happened yet can be moved or edited. */
export function assertReschedulable({
  status,
  kind,
}: {
  status: AppointmentStatus;
  kind: AppointmentKind;
}): void {
  if (status !== 'scheduled' || kind !== 'scheduled') {
    throw new DomainError('CONFLICT');
  }
}

/** What is wrong with the times of a booked slot, if anything (plans/04-appointments A3). */
export function findAppointmentTimeProblem({
  startsAt,
  endsAt,
  now,
}: {
  startsAt: Date;
  endsAt: Date;
  now: Date;
}): { field: 'startsAt' | 'endsAt'; code: FieldErrorCode } | undefined {
  if (endsAt <= startsAt) return { field: 'endsAt', code: 'INVALID_VALUE' };
  const lengthInMinutes =
    (endsAt.getTime() - startsAt.getTime()) / MILLISECONDS_PER_MINUTE;
  if (lengthInMinutes > MAX_APPOINTMENT_MINUTES || endsAt <= now) {
    return { field: 'endsAt', code: 'OUT_OF_RANGE' };
  }
  const daysAhead = (startsAt.getTime() - now.getTime()) / MILLISECONDS_PER_DAY;
  if (daysAhead > MAX_BOOKING_DAYS_AHEAD) {
    return { field: 'startsAt', code: 'OUT_OF_RANGE' };
  }
  return undefined;
}
