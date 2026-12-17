/**
 * What PostgreSQL said, read from the shapes Prisma 7 and the pg adapter use
 * (spike S2, plans/04 §16): a Prisma error carries the driver's cause under
 * `meta.driverAdapterError`, a raw driver error at `cause`.
 */
interface PostgresCause {
  originalCode?: unknown;
  originalMessage?: unknown;
  hint?: unknown;
}

function readPostgresCause(error: unknown): PostgresCause | undefined {
  const errorShape = error as
    | {
        meta?: { driverAdapterError?: { cause?: PostgresCause } };
        cause?: PostgresCause;
      }
    | null
    | undefined;
  return errorShape?.meta?.driverAdapterError?.cause ?? errorShape?.cause;
}

/** SQLSTATE of a unique-index violation. */
export const UNIQUE_VIOLATION_SQLSTATE = '23505';

/** The SQLSTATE (`23P01`, `23505`, ...), or `undefined` for any other error. */
export function getPostgresErrorCode(error: unknown): string | undefined {
  const code = readPostgresCause(error)?.originalCode;
  return typeof code === 'string' ? code : undefined;
}

/** The database's own message; the only place an exclusion constraint is named. Never send it to a client. */
export function getPostgresErrorMessage(error: unknown): string | undefined {
  const message = readPostgresCause(error)?.originalMessage;
  return typeof message === 'string' ? message : undefined;
}

/**
 * The HINT of a `RAISE ... USING HINT`. Our triggers put the API error code
 * there (plans/04-encounters §8), so it is never guessed from message text.
 */
export function getPostgresErrorHint(error: unknown): string | undefined {
  const hint = readPostgresCause(error)?.hint;
  return typeof hint === 'string' ? hint : undefined;
}
