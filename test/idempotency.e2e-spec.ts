import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import {
  IdempotencyTestController,
  idempotencyProbe,
} from './support/idempotency-test.controller.js';
import { bearer } from './support/test-authenticator.js';
import {
  type StandardFixture,
  seedStandardFixture,
} from './support/tenancy-fixtures.js';

const ROUTE = '/api/v1/_idempotency';

/** `Idempotency-Key` behaviour (plans/04 §7.5, D6), real PostgreSQL, no mocks. */
describe('Idempotency-Key (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let fx: StandardFixture;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({
      controllers: [IdempotencyTestController],
      env: { SWAGGER_ENABLED: 'true' },
    });
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });
  beforeEach(async () => {
    await resetTenancyData(owner);
    await owner.$executeRawUnsafe(`TRUNCATE idempotency_keys`);
    fx = await seedStandardFixture(owner);
    idempotencyProbe.handlerRuns = 0;
  });

  const ownerA = () =>
    bearer(fx.a.members['a-owner@example.com']!.userId, fx.a.tenantId);
  const receptionistA = () =>
    bearer(fx.a.members['a-recep@example.com']!.userId, fx.a.tenantId);
  const userMInClinicA = () => bearer(fx.m.userId, fx.a.tenantId);
  const userMInClinicB = () => bearer(fx.m.userId, fx.b.tenantId);

  const post = (
    path: string,
    token: string,
    body: Record<string, unknown>,
    key?: string,
  ) => {
    const call = request(app.getHttpServer())
      .post(`${ROUTE}/${path}`)
      .set('Authorization', token);
    return (key === undefined ? call : call.set('Idempotency-Key', key)).send(
      body,
    );
  };

  const storedRows = () =>
    owner.$queryRawUnsafe<
      { key: string; owner: string | null; response: unknown }[]
    >(`SELECT key, owner, response FROM idempotency_keys`);

  describe('a repeated request', () => {
    it('with no key every call runs (the key is optional)', async () => {
      await post('create', ownerA(), { name: 'x' }).expect(201);
      await post('create', ownerA(), { name: 'x' }).expect(201);
      expect(idempotencyProbe.handlerRuns).toBe(2);
      expect(await storedRows()).toHaveLength(0);
    });

    it('with the same key and body runs once and replays the same status and body', async () => {
      const key = randomUUID();
      const first = await post('create', ownerA(), { name: 'Ana' }, key).expect(
        201,
      );
      const second = await post(
        'create',
        ownerA(),
        { name: 'Ana' },
        key,
      ).expect(201);

      expect(idempotencyProbe.handlerRuns).toBe(1);
      expect(second.body).toEqual(first.body);
      expect(first.body.data).toMatchObject({ handlerRun: 1, name: 'Ana' });
      // Each response is still its own request.
      expect(second.headers['x-request-id']).not.toBe(
        first.headers['x-request-id'],
      );
    });

    it('stores the record under the clinic and user, so scopes cannot collide', async () => {
      const key = randomUUID();
      await post('create', ownerA(), { name: 'Ana' }, key).expect(201);
      const [row] = await storedRows();
      expect(row!.owner).toBeNull(); // completed: no lock owner left
      expect(row!.response).toBeTruthy();
      const decoded = decodeURIComponent(row!.key);
      expect(decoded).toContain(fx.a.tenantId);
      expect(decoded).toContain(fx.a.members['a-owner@example.com']!.userId);
      expect(decoded).toContain(key);
    });

    it('with the same key and a different body is refused: 422 IDEMPOTENCY_KEY_REUSED', async () => {
      const key = randomUUID();
      await post('create', ownerA(), { name: 'Ana' }, key).expect(201);
      const res = await post('create', ownerA(), { name: 'Ben' }, key).expect(
        422,
      );
      expect(res.body.error).toMatchObject({
        status: 422,
        code: 'IDEMPOTENCY_KEY_REUSED',
      });
      expect(res.body.error.requestId).toMatch(/^[0-9a-f-]{36}$/);
      expect(idempotencyProbe.handlerRuns).toBe(1);
    });

    it('with the same key on another URL is refused as well', async () => {
      const key = randomUUID();
      await post('create', ownerA(), { name: 'Ana' }, key).expect(201);
      const res = await post(
        'create-other',
        ownerA(),
        { name: 'Ana' },
        key,
      ).expect(422);
      expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(idempotencyProbe.handlerRuns).toBe(1);
    });

    it('a key that has expired runs the handler again', async () => {
      const key = randomUUID();
      await post('create', ownerA(), { name: 'Ana' }, key).expect(201);
      await owner.$executeRawUnsafe(
        `UPDATE idempotency_keys SET expires_at = now() - interval '1 second'`,
      );
      const again = await post('create', ownerA(), { name: 'Ana' }, key).expect(
        201,
      );
      expect(again.body.data.handlerRun).toBe(2);
    });

    it('a lock whose process died (expired lock) is taken over by the retry', async () => {
      const key = randomUUID();
      await post('create', ownerA(), { name: 'Ana' }, key).expect(201);
      await owner.$executeRawUnsafe(
        `UPDATE idempotency_keys SET owner = gen_random_uuid(), response = NULL,
           expires_at = now() - interval '1 second'`,
      );
      const retry = await post('create', ownerA(), { name: 'Ana' }, key).expect(
        201,
      );
      expect(retry.body.data.handlerRun).toBe(2);
    });
  });

  describe('scope: keys never leak between users or clinics', () => {
    it('another user in the same clinic using the same key runs on its own', async () => {
      const key = randomUUID();
      const byOwner = await post('create', ownerA(), { name: 'Ana' }, key);
      const byReceptionist = await post(
        'create',
        receptionistA(),
        { name: 'Ana' },
        key,
      );
      expect(byOwner.status).toBe(201);
      expect(byReceptionist.status).toBe(201);
      expect(idempotencyProbe.handlerRuns).toBe(2);
      expect(byReceptionist.body.data.userId).toBe(
        fx.a.members['a-recep@example.com']!.userId,
      );
      expect(byReceptionist.body.data.userId).not.toBe(
        byOwner.body.data.userId,
      );
    });

    it('the same user in another clinic using the same key runs on its own and never sees the first clinic', async () => {
      const key = randomUUID();
      const inA = await post('create', userMInClinicA(), { name: 'Ana' }, key);
      const inB = await post('create', userMInClinicB(), { name: 'Ana' }, key);
      expect(inA.body.data.tenantId).toBe(fx.a.tenantId);
      expect(inB.body.data.tenantId).toBe(fx.b.tenantId);
      expect(idempotencyProbe.handlerRuns).toBe(2);
      // And each keeps replaying its own answer.
      const replayInB = await post(
        'create',
        userMInClinicB(),
        { name: 'Ana' },
        key,
      );
      expect(replayInB.body).toEqual(inB.body);
      expect(idempotencyProbe.handlerRuns).toBe(2);
    });
  });

  describe('concurrency', () => {
    it('ten identical requests at once run the handler exactly once', async () => {
      const key = randomUUID();
      const responses = await Promise.all(
        Array.from({ length: 10 }, () =>
          post('create', ownerA(), { name: 'Ana', delayMs: 400 }, key).then(
            (res) => res,
          ),
        ),
      );

      expect(idempotencyProbe.handlerRuns).toBe(1);
      const created = responses.filter((res) => res.status === 201);
      const inProgress = responses.filter((res) => res.status === 409);
      expect(created.length + inProgress.length).toBe(10);
      expect(created.length).toBeGreaterThanOrEqual(1);
      expect(inProgress.length).toBeGreaterThanOrEqual(1);
      for (const res of inProgress) {
        expect(res.body.error).toMatchObject({
          status: 409,
          code: 'IDEMPOTENCY_KEY_IN_USE',
        });
        expect(Number(res.headers['retry-after'])).toBeGreaterThanOrEqual(1);
      }
      // Whoever got a success got the very same one.
      for (const res of created) expect(res.body).toEqual(created[0]!.body);
    });

    it('once the first request has finished, a retry gets the stored answer', async () => {
      const key = randomUUID();
      const racers = await Promise.all([
        post('create', ownerA(), { name: 'Ana', delayMs: 200 }, key),
        post('create', ownerA(), { name: 'Ana', delayMs: 200 }, key),
      ]);
      const winner = racers.find((res) => res.status === 201)!;
      const retry = await post(
        'create',
        ownerA(),
        { name: 'Ana', delayMs: 200 },
        key,
      ).expect(201);
      expect(idempotencyProbe.handlerRuns).toBe(1);
      expect(retry.body).toEqual(winner.body);
    });
  });

  describe('failures are never stored', () => {
    it('a crash (500) is not stored: the retry runs the handler again', async () => {
      const key = randomUUID();
      const crash = await post('create', ownerA(), { crash: true }, key).expect(
        500,
      );
      expect(crash.body.error.code).toBe('INTERNAL_ERROR');
      expect(await storedRows()).toHaveLength(0); // the lock was released
      await post('create', ownerA(), { crash: true }, key).expect(500);
      expect(idempotencyProbe.handlerRuns).toBe(2);
    });

    it('a business error keeps its own code on every attempt (never replayed as a generic CONFLICT)', async () => {
      const key = randomUUID();
      const first = await post(
        'create',
        ownerA(),
        { domainError: true },
        key,
      ).expect(409);
      const second = await post(
        'create',
        ownerA(),
        { domainError: true },
        key,
      ).expect(409);
      expect(first.body.error.code).toBe('LAST_OWNER');
      expect(second.body.error.code).toBe('LAST_OWNER');
      expect(second.body.error.message).toBe(first.body.error.message);
      expect(idempotencyProbe.handlerRuns).toBe(2);
      expect(await storedRows()).toHaveLength(0);
    });

    it('a failed attempt does not stop the same key from succeeding later', async () => {
      const key = randomUUID();
      await post('create', ownerA(), { crash: true }, key).expect(500);
      // The retry carries a different body: the failed attempt left no
      // fingerprint behind to refuse it.
      await post('create', ownerA(), { name: 'Ana' }, key).expect(201);
    });
  });

  describe('invalid keys', () => {
    it.each([
      ['longer than 255 characters', 'k'.repeat(256)],
      ['with a non-ASCII character', 'caf\u00e9-key'],
    ])(
      'a key %s is 400 IDEMPOTENCY_KEY_INVALID and the handler never runs',
      async (_label, key) => {
        const res = await post('create', ownerA(), { name: 'Ana' }, key).expect(
          400,
        );
        expect(res.body.error).toMatchObject({
          status: 400,
          code: 'IDEMPOTENCY_KEY_INVALID',
        });
        expect(idempotencyProbe.handlerRuns).toBe(0);
      },
    );

    it('an empty key means no key', async () => {
      await post('create', ownerA(), { name: 'Ana' }, '').expect(201);
      await post('create', ownerA(), { name: 'Ana' }, '').expect(201);
      expect(idempotencyProbe.handlerRuns).toBe(2);
      expect(await storedRows()).toHaveLength(0);
    });

    it('a route that is not marked ignores the header', async () => {
      const key = randomUUID();
      await post('plain', ownerA(), { name: 'Ana' }, key).expect(201);
      await post('plain', ownerA(), { name: 'Ana' }, key).expect(201);
      expect(idempotencyProbe.handlerRuns).toBe(2);
      expect(await storedRows()).toHaveLength(0);
    });
  });

  describe('authentication still comes first', () => {
    it('an unauthenticated request with a key is 401 and stores nothing', async () => {
      const res = await request(app.getHttpServer())
        .post(`${ROUTE}/create`)
        .set('Idempotency-Key', randomUUID())
        .send({ name: 'Ana' })
        .expect(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
      expect(idempotencyProbe.handlerRuns).toBe(0);
      expect(await storedRows()).toHaveLength(0);
    });
  });

  describe('the contract', () => {
    interface Parameter {
      in: string;
      name: string;
      required?: boolean;
    }
    const documentedHeaders = async (path: string): Promise<Parameter[]> => {
      const doc = (
        await request(app.getHttpServer()).get('/api/docs-json').expect(200)
      ).body as {
        paths: Record<string, { post?: { parameters?: Parameter[] } }>;
      };
      return (doc.paths[`${ROUTE}/${path}`]?.post?.parameters ?? []).filter(
        (parameter) => parameter.in === 'header',
      );
    };

    it('documents an optional Idempotency-Key header on marked routes', async () => {
      expect(await documentedHeaders('create')).toEqual([
        expect.objectContaining({ name: 'Idempotency-Key', required: false }),
      ]);
    });

    it('documents nothing on routes that are not marked', async () => {
      expect(await documentedHeaders('plain')).toEqual([]);
    });
  });
});
