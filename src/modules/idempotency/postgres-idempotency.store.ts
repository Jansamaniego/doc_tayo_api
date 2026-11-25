import { createHash } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import {
  type IdempotencyAcquireResult,
  type IdempotencyStore,
  type IdempotencyStoredPayload,
  IdempotencyStorage,
} from '@nestjs/idempotency';
import { PrismaService } from '../../prisma/prisma.service.js';

/**
 * A btree entry holds about 2.7 kB. Real keys (a scope and a client key of at
 * most 255 characters) are far shorter, but the store contract allows any
 * string, so a longer one is stored as its SHA-256 digest. The marker starts
 * with a character that `encodeURIComponent` always escapes, so no real key
 * (which begins with an encoded scope) can equal a digest key. 600 characters
 * is at most 2.4 kB in UTF-8.
 */
const MAX_VERBATIM_KEY_LENGTH = 600;
const DIGEST_KEY_PREFIX = '|sha256:';

const toRowKey = (key: string): string =>
  key.length <= MAX_VERBATIM_KEY_LENGTH
    ? key
    : `${DIGEST_KEY_PREFIX}${createHash('sha256').update(key).digest('hex')}`;

/** Two callers can swap a free key back and forth; this many tries is far past any real race. */
const MAX_ACQUIRE_ATTEMPTS = 5;

interface FoundRecord {
  owner: string | null;
  fingerprint: string;
  response: IdempotencyStoredPayload | null;
  isLive: boolean;
}

interface FoundRow {
  owner: string | null;
  fingerprint: string;
  response: string | null;
  is_live: boolean;
}

/**
 * Where `@nestjs/idempotency` keeps its records (table `idempotency_keys`).
 * Every state change is ONE statement that checks the owner and the expiry in
 * its `WHERE`, so concurrent requests, a crashed process and a late finisher
 * cannot overwrite each other (the package's store contract; the contract suite
 * runs against this class in test/idempotency-store.e2e-spec.ts). Time is the
 * database's `now()`, never the application's, so several instances agree.
 *
 * The `key` already carries the caller's scope (`<tenantId>:<userId>`), so this
 * is a global table and deliberately not in the tenant-owned registry.
 */
@Injectable()
export class PostgresIdempotencyStore implements IdempotencyStore {
  constructor(
    private readonly prisma: PrismaService,
    storage: IdempotencyStorage,
  ) {
    storage.registerSource(this);
  }

  async acquire(
    key: string,
    owner: string,
    fingerprint: string,
    lockTtl: number,
  ): Promise<IdempotencyAcquireResult> {
    const rowKey = toRowKey(key);
    for (let attempt = 0; attempt < MAX_ACQUIRE_ATTEMPTS; attempt++) {
      // Wins a free key, and takes over an expired lock or record with a write
      // that re-checks the expiry, so exactly one of many callers wins.
      const won = await this.prisma.$queryRaw<{ key: string }[]>`
        INSERT INTO idempotency_keys (key, owner, fingerprint, response, expires_at)
        VALUES (${rowKey}, ${owner}, ${fingerprint}, NULL,
                now() + (${lockTtl}::double precision * interval '1 millisecond'))
        ON CONFLICT (key) DO UPDATE
          SET owner = EXCLUDED.owner,
              fingerprint = EXCLUDED.fingerprint,
              response = NULL,
              expires_at = EXCLUDED.expires_at,
              created_at = now()
          WHERE idempotency_keys.expires_at <= now()
        RETURNING key`;
      if (won.length === 1) return { state: 'acquired' };

      const found = await this.findRecord(rowKey);
      // The record expired or was released between the two statements: try again.
      if (!found?.isLive) continue;
      if (found.owner !== null) {
        return { state: 'in-flight', fingerprint: found.fingerprint };
      }
      if (found.response) {
        return {
          state: 'completed',
          fingerprint: found.fingerprint,
          response: found.response,
        };
      }
    }
    throw new Error(
      'Could not settle an idempotency key after repeated tries.',
    );
  }

  async complete(
    key: string,
    owner: string,
    response: IdempotencyStoredPayload,
    ttl: number,
  ): Promise<boolean> {
    const changedRows = await this.prisma.$executeRaw`
      UPDATE idempotency_keys
         SET owner = NULL,
             response = ${JSON.stringify(response)},
             expires_at = now() + (${ttl}::double precision * interval '1 millisecond')
       WHERE key = ${toRowKey(key)} AND owner = ${owner} AND expires_at > now()`;
    return changedRows === 1;
  }

  async release(key: string, owner: string): Promise<boolean> {
    const deletedRows = await this.prisma.$executeRaw`
      DELETE FROM idempotency_keys
       WHERE key = ${toRowKey(key)} AND owner = ${owner} AND expires_at > now()`;
    return deletedRows === 1;
  }

  async extend(key: string, owner: string, lockTtl: number): Promise<boolean> {
    const changedRows = await this.prisma.$executeRaw`
      UPDATE idempotency_keys
         SET expires_at = now() + (${lockTtl}::double precision * interval '1 millisecond')
       WHERE key = ${toRowKey(key)} AND owner = ${owner} AND expires_at > now()`;
    return changedRows === 1;
  }

  private async findRecord(rowKey: string): Promise<FoundRecord | undefined> {
    const rows = await this.prisma.$queryRaw<FoundRow[]>`
      SELECT owner, fingerprint, response, expires_at > now() AS is_live
        FROM idempotency_keys WHERE key = ${rowKey}`;
    const row = rows[0];
    if (!row) return undefined;
    return {
      owner: row.owner,
      fingerprint: row.fingerprint,
      response:
        row.response === null
          ? null
          : (JSON.parse(row.response) as IdempotencyStoredPayload),
      isLive: row.is_live,
    };
  }
}
