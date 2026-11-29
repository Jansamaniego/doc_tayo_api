import { Prisma } from '../../generated/prisma/client.js';
import {
  getPostgresErrorCode,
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
