import { DomainError } from '../../../common/errors/domain-error.js';
import {
  getPostgresErrorCode,
  getPostgresErrorMessage,
} from '../../../common/errors/postgres-error.js';

const EXCLUSION_VIOLATION_SQLSTATE = '23P01';
const NO_OVERLAP_CONSTRAINT = 'appointments_no_overlap';

/**
 * The database is what refuses a double booking. The violation aborts the
 * transaction, so call this around the whole `$transaction`. Anything else is
 * rethrown unchanged.
 */
export function rethrowOverlapAsDomainError(error: unknown): never {
  const isOverlap =
    getPostgresErrorCode(error) === EXCLUSION_VIOLATION_SQLSTATE &&
    getPostgresErrorMessage(error)?.includes(NO_OVERLAP_CONSTRAINT) === true;
  if (isOverlap) throw new DomainError('APPOINTMENT_OVERLAP');
  throw error;
}

const DEADLOCK_SQLSTATE = '40P01';
const MAX_DEADLOCK_ATTEMPTS = 3;

/**
 * Runs a transaction that takes or moves a slot. Two conflicting writes at the
 * same instant can end in a deadlock instead of the constraint violation (each
 * waits for the other); the one PostgreSQL aborts runs again and then gets the
 * real answer.
 */
export async function runSlotTransaction<T>(
  transaction: () => Promise<T>,
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await transaction();
    } catch (error) {
      const isDeadlock = getPostgresErrorCode(error) === DEADLOCK_SQLSTATE;
      if (!isDeadlock || attempt === MAX_DEADLOCK_ATTEMPTS) {
        rethrowOverlapAsDomainError(error);
      }
    }
  }
}
