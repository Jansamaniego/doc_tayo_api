import { DomainError } from '../../../common/errors/domain-error.js';
import type { AppointmentStatus } from '../../../generated/prisma/client.js';
import {
  assertReschedulable,
  assertTransitionAllowed,
  findAppointmentTimeProblem,
} from './appointment.policy.js';

const ALL_STATUSES: AppointmentStatus[] = [
  'scheduled',
  'checked_in',
  'completed',
  'cancelled',
  'no_show',
];
const TIME_ZONE = 'Asia/Manila';
/** 2026-12-07 09:00 in Manila. */
const STARTS_AT = new Date('2026-12-07T01:00:00Z');

const expectConflict = (action: () => void) => {
  expect(action).toThrow(DomainError);
  expect(action).toThrow(
    expect.objectContaining({ code: 'CONFLICT' }) as unknown as Error,
  );
};

const checkIn = (status: AppointmentStatus, now: string) => () =>
  assertTransitionAllowed({
    appointment: { status, startsAt: STARTS_AT },
    transition: {
      action: 'check_in',
      now: new Date(now),
      timeZone: TIME_ZONE,
    },
  });
const noShow = (status: AppointmentStatus, now: Date) => () =>
  assertTransitionAllowed({
    appointment: { status, startsAt: STARTS_AT },
    transition: { action: 'no_show', now },
  });
const cancel = (status: AppointmentStatus) => () =>
  assertTransitionAllowed({
    appointment: { status, startsAt: STARTS_AT },
    transition: { action: 'cancel' },
  });

const complete = (status: AppointmentStatus) => () =>
  assertTransitionAllowed({
    appointment: { status, startsAt: STARTS_AT },
    transition: { action: 'complete' },
  });

describe('appointment policy: transitions (plans/04-appointments §6)', () => {
  it.each(ALL_STATUSES)(
    'complete (signing the consultation, plans/04-encounters §7.3) from %s',
    (status) => {
      if (status === 'checked_in') expect(complete(status)).not.toThrow();
      else expectConflict(complete(status));
    },
  );

  it.each(ALL_STATUSES)('check-in from %s', (status) => {
    const action = checkIn(status, '2026-12-07T00:00:00Z');
    if (status === 'scheduled') expect(action).not.toThrow();
    else expectConflict(action);
  });

  it.each([
    ['at the local midnight that starts the day', '2026-12-06T16:00:00Z'],
    ['late the same local day', '2026-12-07T15:59:00Z'],
  ])('allows check-in %s', (_label, now) => {
    expect(checkIn('scheduled', now)).not.toThrow();
  });

  it.each([
    ['the local day before', '2026-12-06T15:59:00Z'],
    ['the local day after', '2026-12-07T16:00:00Z'],
  ])('refuses check-in on %s', (_label, now) => {
    expectConflict(checkIn('scheduled', now));
  });

  it.each(ALL_STATUSES)('cancel from %s', (status) => {
    if (status === 'scheduled' || status === 'checked_in') {
      expect(cancel(status)).not.toThrow();
    } else expectConflict(cancel(status));
  });

  it.each(ALL_STATUSES)(
    'no-show from %s once the start has passed',
    (status) => {
      const action = noShow(status, new Date(STARTS_AT.getTime() + 60_000));
      if (status === 'scheduled') expect(action).not.toThrow();
      else expectConflict(action);
    },
  );

  it('allows no-show exactly at the start and refuses it a minute before', () => {
    expect(noShow('scheduled', STARTS_AT)).not.toThrow();
    expectConflict(noShow('scheduled', new Date(STARTS_AT.getTime() - 60_000)));
  });
});

describe('appointment policy: rescheduling', () => {
  it.each(ALL_STATUSES)('a scheduled-kind appointment that is %s', (status) => {
    const action = () => assertReschedulable({ status, kind: 'scheduled' });
    if (status === 'scheduled') expect(action).not.toThrow();
    else expectConflict(action);
  });

  it.each(ALL_STATUSES)('never a walk-in (%s)', (status) => {
    expectConflict(() => assertReschedulable({ status, kind: 'walk_in' }));
  });
});

describe('appointment policy: booking times (A3)', () => {
  const now = new Date('2026-12-07T00:00:00Z');
  const at = (minutesFromNow: number) =>
    new Date(now.getTime() + minutesFromNow * 60_000);
  const DAY_MINUTES = 24 * 60;
  const problem = (from: number, to: number) =>
    findAppointmentTimeProblem({ startsAt: at(from), endsAt: at(to), now });

  it.each([
    ['a normal slot', 60, 90],
    ['exactly eight hours', 60, 60 + 480],
    ['one that already started but has not ended', -30, 30],
    ['one exactly 366 days ahead', 366 * DAY_MINUTES, 366 * DAY_MINUTES + 30],
  ])('accepts %s', (_label, from, to) => {
    expect(problem(from, to)).toBeUndefined();
  });

  it.each([
    ['ends before it starts', 90, 60, 'endsAt', 'INVALID_VALUE'],
    ['has no length', 60, 60, 'endsAt', 'INVALID_VALUE'],
    ['is longer than eight hours', 60, 60 + 481, 'endsAt', 'OUT_OF_RANGE'],
    ['ends now', -30, 0, 'endsAt', 'OUT_OF_RANGE'],
    ['is in the past', -90, -60, 'endsAt', 'OUT_OF_RANGE'],
    [
      'starts more than 366 days ahead',
      366 * DAY_MINUTES + 1,
      366 * DAY_MINUTES + 31,
      'startsAt',
      'OUT_OF_RANGE',
    ],
  ])('refuses a slot that %s', (_label, from, to, field, code) => {
    expect(problem(from, to)).toEqual({ field, code });
  });
});
