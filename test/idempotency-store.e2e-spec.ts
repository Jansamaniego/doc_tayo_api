import type { NestExpressApplication } from '@nestjs/platform-express';
import { idempotencyStoreContract } from '@nestjs/idempotency/testing';
import { PostgresIdempotencyStore } from '../src/modules/idempotency/postgres-idempotency.store.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient } from './support/db.js';

/**
 * The package's own contract suite, run against our PostgreSQL store: atomic
 * acquire (16 callers racing for one key, a free one, an expired lock and an
 * expired record), owner-checked complete/release/extend, and expiry.
 *
 * Expiry is judged by the database clock, which a test cannot move, and
 * sleeping makes the suite flaky on a machine that stalls for a second (seen on
 * WSL2). So "advancing time" moves every stored expiry into the past instead:
 * the same `expires_at <= now()` predicates run, deterministically and at once.
 */
describe('PostgresIdempotencyStore honours the @nestjs/idempotency store contract (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let store: PostgresIdempotencyStore;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp();
    store = app.get(PostgresIdempotencyStore);
    await owner.$executeRawUnsafe(`TRUNCATE idempotency_keys`);
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });

  const advanceDatabaseTime = (milliseconds: number) =>
    owner.$executeRaw`UPDATE idempotency_keys
      SET expires_at = expires_at - (${milliseconds}::double precision * interval '1 millisecond')`;

  for (const contractCase of idempotencyStoreContract(() => store, {
    lockTtl: 1000,
    advanceTime: advanceDatabaseTime,
    concurrent: { callers: 16 },
  })) {
    it(contractCase.name, contractCase.run);
  }
});
