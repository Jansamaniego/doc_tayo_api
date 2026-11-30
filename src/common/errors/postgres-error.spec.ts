import { Prisma } from '../../generated/prisma/client.js';
import {
  getPostgresErrorCode,
  getPostgresErrorHint,
  getPostgresErrorMessage,
} from './postgres-error.js';

const prismaError = (code: string, meta: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError('x', {
    code,
    clientVersion: 'x',
    meta,
  });

/** The shapes found in spike S2 (plans/04 §16). */
describe('getPostgresErrorCode', () => {
  const cause = {
    originalCode: '23P01',
    originalMessage:
      'conflicting key value violates exclusion constraint "some_constraint"',
  };

  it.each(['P2039', 'P2010', 'P2002'])(
    'reads the SQLSTATE of a Prisma %s error',
    (code) => {
      const error = prismaError(code, { driverAdapterError: { cause } });
      expect(getPostgresErrorCode(error)).toBe('23P01');
      expect(getPostgresErrorMessage(error)).toBe(cause.originalMessage);
    },
  );

  it('reads a raw DriverAdapterError', () => {
    const error = Object.assign(new Error('x'), { cause });
    expect(getPostgresErrorCode(error)).toBe('23P01');
    expect(getPostgresErrorMessage(error)).toBe(cause.originalMessage);
  });

  it.each([
    ['a plain error', new Error('x')],
    ['a Prisma error without a driver cause', prismaError('P2025', {})],
    ['null', null],
    ['a string', '23P01'],
  ])('is undefined for %s', (_label, error) => {
    expect(getPostgresErrorCode(error)).toBeUndefined();
    expect(getPostgresErrorMessage(error)).toBeUndefined();
  });
});

/** A trigger's `RAISE ... USING HINT` (plans/04-encounters §8; M1 check, 2026-11-29). */
describe('getPostgresErrorHint', () => {
  const cause = {
    originalCode: 'P0001',
    originalMessage: 'encounter is not a draft',
    hint: 'RECORD_FINALIZED',
  };

  it.each(['P2039', 'P2010'])('reads the hint of a Prisma %s error', (code) => {
    const error = prismaError(code, { driverAdapterError: { cause } });
    expect(getPostgresErrorCode(error)).toBe('P0001');
    expect(getPostgresErrorHint(error)).toBe('RECORD_FINALIZED');
  });

  it('reads the hint of a raw DriverAdapterError', () => {
    const error = Object.assign(new Error('x'), { cause });
    expect(getPostgresErrorHint(error)).toBe('RECORD_FINALIZED');
  });

  it.each([
    [
      'an error without a hint',
      prismaError('P2039', {
        driverAdapterError: { cause: { originalCode: 'P0001' } },
      }),
    ],
    ['a non-text hint', Object.assign(new Error('x'), { cause: { hint: 42 } })],
    ['a plain error', new Error('x')],
    ['null', null],
  ])('is undefined for %s', (_label, error) => {
    expect(getPostgresErrorHint(error)).toBeUndefined();
  });
});
