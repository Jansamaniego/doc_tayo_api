import { DomainError } from '../../../common/errors/domain-error.js';
import { Prisma } from '../../../generated/prisma/client.js';
import { rethrowEncounterWriteError } from './encounter-draft-guard.js';

/** The shape a typed Prisma call gives for a trigger RAISE (M1 check, 2026-11-29). */
const databaseError = (cause: Record<string, unknown>, code = 'P2039') =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code,
    clientVersion: 'x',
    meta: { driverAdapterError: { cause } },
  });

const codeOf = (error: unknown) => {
  try {
    rethrowEncounterWriteError(error);
  } catch (thrown) {
    return thrown instanceof DomainError ? thrown.code : thrown;
  }
  throw new Error('rethrowEncounterWriteError returned');
};

describe('rethrowEncounterWriteError (plans/04-encounters §8)', () => {
  it('turns the immutability trigger into RECORD_FINALIZED', () => {
    expect(
      codeOf(
        databaseError({ originalCode: 'P0001', hint: 'RECORD_FINALIZED' }),
      ),
    ).toBe('RECORD_FINALIZED');
  });

  it('turns the amendment trigger into CONFLICT', () => {
    expect(
      codeOf(databaseError({ originalCode: 'P0001', hint: 'CONFLICT' })),
    ).toBe('CONFLICT');
  });

  it('turns a unique violation (a second consultation for an appointment) into CONFLICT', () => {
    expect(codeOf(databaseError({ originalCode: '23505' }, 'P2002'))).toBe(
      'CONFLICT',
    );
  });

  it.each([
    [
      'a RAISE with another hint',
      databaseError({ originalCode: 'P0001', hint: 'SOMETHING' }),
    ],
    ['a RAISE without a hint', databaseError({ originalCode: 'P0001' })],
    ['a check violation', databaseError({ originalCode: '23514' })],
    ['a plain error', new Error('boom')],
    ['a domain error', new DomainError('NOT_FOUND')],
  ])('passes %s through unchanged', (_label, error) => {
    expect(codeOf(error)).toBe(
      error instanceof DomainError ? 'NOT_FOUND' : error,
    );
  });
});
