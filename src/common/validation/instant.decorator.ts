import { applyDecorators } from '@nestjs/common';
import { IsISO8601, Matches } from 'class-validator';

/** Date, time to the whole minute, and a zone: `2026-12-07T09:00+08:00`. */
const INSTANT_TO_THE_MINUTE =
  /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:00(\.0+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

/**
 * A moment in time sent by a client. A time without a zone is refused because
 * "09:00" means nothing without one; seconds are refused; strict ISO 8601
 * refuses impossible dates such as 30 February.
 */
export const IsInstantToTheMinute = () =>
  applyDecorators(Matches(INSTANT_TO_THE_MINUTE), IsISO8601({ strict: true }));

/** Date, time and a zone; seconds allowed: `2026-12-07T09:00:30+08:00`. */
const INSTANT_WITH_ZONE =
  /^\d{4}-\d{2}-\d{2}T([01]\d|2[0-3]):[0-5]\d(:[0-5]\d(\.\d+)?)?(Z|[+-]([01]\d|2[0-3]):[0-5]\d)$/;

/** A moment that was observed (a measurement), to the second; the zone is still required. */
export const IsInstant = () =>
  applyDecorators(Matches(INSTANT_WITH_ZONE), IsISO8601({ strict: true }));
