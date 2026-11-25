import {
  BadRequestException,
  HttpException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Prisma } from '../../generated/prisma/client.js';
import { DomainError } from './domain-error.js';
import { toApiError } from './to-api-error.js';
import { RequestValidationException } from './validation.js';

const prismaError = (code: string) =>
  new Prisma.PrismaClientKnownRequestError('internal text', {
    code,
    clientVersion: 'x',
    meta: { target: ['email'] },
  });

describe('toApiError', () => {
  it('maps DomainError to its catalog entry', () => {
    expect(toApiError(new DomainError('CONFLICT'))).toMatchObject({
      status: 409,
      code: 'CONFLICT',
    });
  });

  it('maps validation failures with details', () => {
    const error = toApiError(
      new RequestValidationException([
        { field: 'email', code: 'INVALID_FORMAT', message: 'x' },
      ]),
    );
    expect(error).toMatchObject({ status: 400, code: 'VALIDATION_FAILED' });
    expect(error.details).toHaveLength(1);
  });

  it.each([
    ['entity.parse.failed', 400, 'MALFORMED_JSON'],
    ['entity.too.large', 413, 'PAYLOAD_TOO_LARGE'],
    ['charset.unsupported', 415, 'UNSUPPORTED_MEDIA_TYPE'],
  ])('maps body-parser error %s', (type, status, code) => {
    expect(toApiError(Object.assign(new Error('x'), { type }))).toMatchObject({
      status,
      code,
    });
  });

  it.each([
    ['P2002', 409, 'CONFLICT_UNIQUE'],
    ['P2025', 404, 'NOT_FOUND'],
    ['P2003', 409, 'CONFLICT_REFERENCE'],
    ['P1001', 503, 'SERVICE_UNAVAILABLE'],
    ['P2010', 500, 'INTERNAL_ERROR'],
  ])('maps Prisma %s', (prisma, status, code) => {
    const result = toApiError(prismaError(prisma));
    expect(result).toMatchObject({ status, code });
    expect(JSON.stringify(result)).not.toContain('internal text');
    expect(JSON.stringify(result)).not.toContain('email');
  });

  it('maps unmatched routes, health failures and generic HttpExceptions', () => {
    expect(toApiError(new NotFoundException('Cannot GET /nope'))).toMatchObject(
      { code: 'ROUTE_NOT_FOUND' },
    );
    expect(
      toApiError(new ServiceUnavailableException({ details: 'host=secret' })),
    ).toMatchObject({ status: 503, code: 'NOT_READY' });
    expect(
      toApiError(new BadRequestException('developer text')),
    ).not.toHaveProperty('message', 'developer text');
  });

  it('hides unexpected errors behind INTERNAL_ERROR', () => {
    const result = toApiError(new Error('postgres://u:pw@host/db'));
    expect(result).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
    expect(JSON.stringify(result)).not.toContain('postgres');
  });
});

/** What @nestjs/idempotency throws (contexts/http.context.js `reject`). */
const idempotencyRejection = (status: number, code: string) =>
  new HttpException(
    { statusCode: status, error: 'x', code, message: 'package text' },
    status,
  );

describe('Phase 5.0 error codes (plans/04 §10)', () => {
  it.each([
    ['VERSION_CONFLICT', 409],
    ['TENANT_MISMATCH', 409],
    ['IDEMPOTENCY_KEY_REUSED', 422],
    ['IDEMPOTENCY_KEY_IN_USE', 409],
    ['IDEMPOTENCY_KEY_INVALID', 400],
  ])('%s answers %i', (code, status) => {
    expect(
      toApiError(new DomainError(code as 'VERSION_CONFLICT')),
    ).toMatchObject({ status, code });
  });
});

describe('toApiError: @nestjs/idempotency rejections become catalog errors', () => {
  it.each([
    [422, 'IDEMPOTENCY_KEY_REUSED'],
    [409, 'IDEMPOTENCY_KEY_IN_USE'],
    [400, 'IDEMPOTENCY_KEY_INVALID'],
  ])('%i %s keeps its own code and the catalog message', (status, code) => {
    const error = toApiError(idempotencyRejection(status, code));
    expect(error).toMatchObject({ status, code });
    expect(error.message).not.toBe('package text');
  });

  it('a required-key rejection is a plain bad request (keys are optional here, so it cannot normally happen)', () => {
    expect(
      toApiError(idempotencyRejection(400, 'IDEMPOTENCY_KEY_REQUIRED')),
    ).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
  });

  it('an unreadable stored record is an internal error, never the stored data', () => {
    expect(
      toApiError(idempotencyRejection(500, 'IDEMPOTENCY_RECORD_UNREADABLE')),
    ).toMatchObject({ status: 500, code: 'INTERNAL_ERROR' });
  });

  it('an unrelated HttpException with a code field is not mistaken for one', () => {
    expect(
      toApiError(new HttpException({ code: 'IDEMPOTENCY_KEY_REUSED_X' }, 409)),
    ).toMatchObject({ status: 409, code: 'CONFLICT' });
  });
});
