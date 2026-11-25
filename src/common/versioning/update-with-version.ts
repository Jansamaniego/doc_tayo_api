import { DomainError } from '../errors/domain-error.js';

/** Every versioned table (patients, appointments, encounters) has this column. */
export interface VersionedRow {
  version: number;
}

/**
 * Optimistic locking (plans/04 §7.9). The caller's update must match on
 * `{ id, version: expectedVersion }` and increment `version` in the same
 * statement, so a stale write changes nothing:
 *
 * ```ts
 * updateWithVersion({
 *   id,
 *   expectedVersion,
 *   updateMatching: (where) =>
 *     tx.patient.updateMany({ where, data: { ...fields, version: { increment: 1 } } }),
 *   findCurrent: () => tx.patient.findUnique({ where: { id } }),
 * });
 * ```
 *
 * Zero rows changed means either the row does not exist (or belongs to another
 * clinic: the tenant client hides it) -> `NOT_FOUND`, or someone else saved
 * first -> `VERSION_CONFLICT`. The client reloads the record and merges.
 * Callers run it inside their transaction so the answer and the audit entry
 * stay together.
 */
export async function updateWithVersion<Row extends VersionedRow>({
  id,
  expectedVersion,
  updateMatching,
  findCurrent,
}: {
  id: string;
  expectedVersion: number;
  updateMatching: (where: {
    id: string;
    version: number;
  }) => Promise<{ count: number }>;
  findCurrent: () => Promise<Row | null>;
}): Promise<Row> {
  const { count } = await updateMatching({ id, version: expectedVersion });
  const current = await findCurrent();
  if (count === 1) {
    if (!current) {
      throw new Error('The row vanished right after a successful update.');
    }
    return current;
  }
  if (!current) throw new DomainError('NOT_FOUND');
  throw new DomainError('VERSION_CONFLICT');
}
