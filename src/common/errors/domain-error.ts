import {
  ERROR_CODES,
  type ErrorCode,
  FIELD_ERROR_CODES,
  type FieldError,
  type FieldErrorCode,
} from './error-codes.js';

/**
 * Business-rule error thrown by services. Status and default message come from
 * the catalog. Messages must be static text: never interpolate patient data or
 * other values, because error messages reach logs and traces.
 */
export class DomainError extends Error {
  readonly status: number;

  constructor(
    readonly code: ErrorCode,
    readonly options: {
      message?: string;
      details?: FieldError[];
      /** Sent as the `Retry-After` header (seconds), e.g. for account lockout. */
      retryAfterSeconds?: number;
    } = {},
  ) {
    super(options.message ?? ERROR_CODES[code].message);
    this.name = 'DomainError';
    this.status = ERROR_CODES[code].status;
  }
}

/** `400 VALIDATION_FAILED` for one field, as the validation pipe would answer it. */
export function rejectField(field: string, code: FieldErrorCode): never {
  throw new DomainError('VALIDATION_FAILED', {
    details: [{ field, code, message: FIELD_ERROR_CODES[code] }],
  });
}
