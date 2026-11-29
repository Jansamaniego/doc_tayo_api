/**
 * What PostgreSQL said, read from the shapes Prisma 7 and the pg adapter use
 * (spike S2, plans/04 §16): a Prisma error carries the driver's cause under
 * `meta.driverAdapterError`, a raw driver error at `cause`.
 */
interface PostgresCause {
  originalCode?: unknown;
  originalMessage?: unknown;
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
