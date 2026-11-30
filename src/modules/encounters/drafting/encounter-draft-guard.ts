import { DomainError } from '../../../common/errors/domain-error.js';
import {
  getPostgresErrorCode,
  getPostgresErrorHint,
} from '../../../common/errors/postgres-error.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';

const RAISED_EXCEPTION_SQLSTATE = 'P0001';
const UNIQUE_VIOLATION_SQLSTATE = '23505';
/** The HINTs our triggers raise with (migration `encounters`). */
const TRIGGER_HINTS = new Set(['RECORD_FINALIZED', 'CONFLICT'] as const);
type TriggerHint = 'RECORD_FINALIZED' | 'CONFLICT';

/**
 * Turns what the database refuses into the API's answer (plans/04-encounters
 * §8): an immutability trigger (`RECORD_FINALIZED`), the amendment trigger
 * (`CONFLICT`), or a unique index (a second consultation for one appointment,
 * a second primary diagnosis: `CONFLICT`). Anything else is rethrown unchanged.
 * A refused statement aborts the transaction, so call this around the whole
 * `$transaction`.
 */
export function rethrowEncounterWriteError(error: unknown): never {
  const sqlState = getPostgresErrorCode(error);
  const hint = getPostgresErrorHint(error);
  if (
    sqlState === RAISED_EXCEPTION_SQLSTATE &&
    hint !== undefined &&
    TRIGGER_HINTS.has(hint as TriggerHint)
  ) {
    throw new DomainError(hint as TriggerHint);
  }
  if (sqlState === UNIQUE_VIOLATION_SQLSTATE) throw new DomainError('CONFLICT');
  throw error;
}

/**
 * Takes the encounter's row lock and moves its version on, while it is still a
 * draft. Every write to a draft starts here, so writes to one consultation run
 * one after the other: a diagnosis sent while the doctor signs either lands
 * before the signature reads the diagnoses or meets a signed record.
 *
 * `expectedVersion` is given by saves, signing and voiding (child writes take
 * none, E9). A save or a child write on a record that is no longer a draft is
 * `RECORD_FINALIZED` even with a stale version (the client must stop, not
 * reload and retry); signing and voiding check the version first and answer
 * `CONFLICT` (`whenNotDraft`).
 */
export async function lockDraftEncounter(
  tx: TenantTransaction,
  {
    encounterId,
    updatedByMembershipId,
    expectedVersion,
    whenNotDraft,
  }: {
    encounterId: string;
    updatedByMembershipId: string;
    expectedVersion?: number;
    whenNotDraft: 'RECORD_FINALIZED' | 'CONFLICT';
  },
): Promise<void> {
  const { count } = await tx.encounter.updateMany({
    where: {
      id: encounterId,
      status: 'draft',
      ...(expectedVersion !== undefined && { version: expectedVersion }),
    },
    data: { updatedByMembershipId, version: { increment: 1 } },
  });
  if (count === 1) return;
  const currentEncounter = await tx.encounter.findUnique({
    where: { id: encounterId },
    select: { status: true, version: true },
  });
  if (!currentEncounter) throw new DomainError('NOT_FOUND');
  const isStale =
    expectedVersion !== undefined &&
    currentEncounter.version !== expectedVersion;
  if (whenNotDraft === 'RECORD_FINALIZED') {
    if (currentEncounter.status !== 'draft') {
      throw new DomainError('RECORD_FINALIZED');
    }
    throw new DomainError('VERSION_CONFLICT');
  }
  if (isStale) throw new DomainError('VERSION_CONFLICT');
  throw new DomainError('CONFLICT');
}
