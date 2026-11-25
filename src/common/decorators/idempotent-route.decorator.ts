import { applyDecorators } from '@nestjs/common';
import { Idempotent } from '@nestjs/idempotency';
import { ApiHeader, ApiResponse } from '@nestjs/swagger';

/**
 * Makes retries of a creating request safe: a repeat with the same
 * `Idempotency-Key` header and body runs the handler once and replays the first
 * answer for 24 hours (plans/04 §7.5). The header is optional, so clients that
 * do not send it behave as before. Put it on `POST`s that create things
 * (patients, appointments, later invoices and payments), on tenant-scoped
 * routes only: the key is scoped to the signed-in user and clinic.
 *
 * Routes that document their own 409 or 422 response should mention
 * `IDEMPOTENCY_KEY_IN_USE` (409) and `IDEMPOTENCY_KEY_REUSED` (422) there.
 */
export const IdempotentRoute = () =>
  applyDecorators(
    Idempotent(),
    ApiHeader({
      name: 'Idempotency-Key',
      required: false,
      description:
        'Optional unique value (a UUID is ideal, 1 to 255 printable ASCII characters). ' +
        'Send the same key when retrying this request after a timeout or a double tap: ' +
        'it is carried out once and the first answer is repeated for 24 hours. ' +
        'The same key with a different body is refused (422 IDEMPOTENCY_KEY_REUSED); ' +
        'while the first request is still running a retry is refused (409 IDEMPOTENCY_KEY_IN_USE, see Retry-After). ' +
        'Only successful requests are remembered.',
    }),
    ApiResponse({
      status: 409,
      description:
        'IDEMPOTENCY_KEY_IN_USE: the first request with this key is still running.',
    }),
    ApiResponse({
      status: 422,
      description:
        'IDEMPOTENCY_KEY_REUSED: this key was already used with a different request.',
    }),
  );
