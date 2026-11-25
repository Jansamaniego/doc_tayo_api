import { vi } from 'vitest';
import { DomainError } from '../errors/domain-error.js';
import { updateWithVersion } from './update-with-version.js';

interface Row {
  id: string;
  version: number;
  note: string;
}

/** An in-memory table with the same compare-and-set behaviour as `updateMany`. */
function fakeTable(initial: Row | null) {
  let row = initial ? { ...initial } : null;
  const updateMatching = vi.fn(
    async (where: { id: string; version: number }) => {
      if (row && row.id === where.id && row.version === where.version) {
        row = { ...row, version: row.version + 1, note: 'changed' };
        return { count: 1 };
      }
      return { count: 0 };
    },
  );
  const findCurrent = vi.fn(async () => (row ? { ...row } : null));
  return {
    updateMatching,
    findCurrent,
    /** Another writer got there first. */
    bumpBehindOurBack: () => {
      row = row ? { ...row, version: row.version + 1 } : row;
    },
  };
}

const codeOf = async (promise: Promise<unknown>) =>
  ((await promise.catch((error: unknown) => error)) as DomainError).code;

describe('updateWithVersion (optimistic locking, plans/04 §7.9)', () => {
  it('updates when the version matches and returns the re-read row with the new version', async () => {
    const table = fakeTable({ id: 'p1', version: 3, note: 'old' });

    const updated = await updateWithVersion({
      id: 'p1',
      expectedVersion: 3,
      ...table,
    });

    expect(updated).toEqual({ id: 'p1', version: 4, note: 'changed' });
    expect(table.updateMatching).toHaveBeenCalledExactlyOnceWith({
      id: 'p1',
      version: 3,
    });
    expect(table.findCurrent).toHaveBeenCalledTimes(1);
  });

  it('a stale version is VERSION_CONFLICT (409) and changes nothing', async () => {
    const table = fakeTable({ id: 'p1', version: 5, note: 'old' });

    const promise = updateWithVersion({
      id: 'p1',
      expectedVersion: 4,
      ...table,
    });

    expect(await codeOf(promise)).toBe('VERSION_CONFLICT');
    expect((await table.findCurrent())!.version).toBe(5);
    expect((await table.findCurrent())!.note).toBe('old');
  });

  it('a version from the future is also a conflict, not a success', async () => {
    const table = fakeTable({ id: 'p1', version: 1, note: 'old' });
    expect(
      await codeOf(
        updateWithVersion({ id: 'p1', expectedVersion: 2, ...table }),
      ),
    ).toBe('VERSION_CONFLICT');
  });

  it('a missing row is NOT_FOUND (404), not a conflict', async () => {
    const table = fakeTable(null);
    expect(
      await codeOf(
        updateWithVersion({ id: 'nope', expectedVersion: 1, ...table }),
      ),
    ).toBe('NOT_FOUND');
  });

  it('a row that is not visible to the caller (another clinic) looks missing: 404', async () => {
    // The tenant client filters by clinic, so a foreign id reads back as null.
    const table = fakeTable(null);
    const error = (await updateWithVersion({
      id: 'foreign-id',
      expectedVersion: 1,
      ...table,
    }).catch((caught: unknown) => caught)) as DomainError;
    expect(error).toBeInstanceOf(DomainError);
    expect(error.status).toBe(404);
  });

  it('two writers with the same version: exactly one wins, the other gets the conflict', async () => {
    const table = fakeTable({ id: 'p1', version: 1, note: 'old' });

    const results = await Promise.allSettled([
      updateWithVersion({ id: 'p1', expectedVersion: 1, ...table }),
      updateWithVersion({ id: 'p1', expectedVersion: 1, ...table }),
    ]);

    expect(results.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    const rejected = results.find(
      (result): result is PromiseRejectedResult => result.status === 'rejected',
    )!;
    expect((rejected.reason as DomainError).code).toBe('VERSION_CONFLICT');
  });

  it('a writer that bumps the version between our read and our write causes a conflict', async () => {
    const table = fakeTable({ id: 'p1', version: 1, note: 'old' });
    table.bumpBehindOurBack();
    expect(
      await codeOf(
        updateWithVersion({ id: 'p1', expectedVersion: 1, ...table }),
      ),
    ).toBe('VERSION_CONFLICT');
  });

  it('errors raised by the update itself pass through untouched', async () => {
    const failure = new DomainError('FORBIDDEN');
    await expect(
      updateWithVersion({
        id: 'p1',
        expectedVersion: 1,
        updateMatching: () => Promise.reject(failure),
        findCurrent: () => Promise.resolve(null),
      }),
    ).rejects.toBe(failure);
  });

  it('a row that vanishes right after a successful update is a programming error, not a 404', async () => {
    await expect(
      updateWithVersion({
        id: 'p1',
        expectedVersion: 1,
        updateMatching: () => Promise.resolve({ count: 1 }),
        findCurrent: () => Promise.resolve(null),
      }),
    ).rejects.toThrow(/vanished|not found after/i);
  });
});
