import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import type { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { bearer } from './support/test-authenticator.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';
const SERVICE_KEYS = [
  'createdAt',
  'currency',
  'defaultDurationMinutes',
  'description',
  'id',
  'isActive',
  'name',
  'price',
  'updatedAt',
];

/** The services catalog (plans/04-services-catalog.md §9). */
describe('services catalog (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let a: SeededClinic;
  let b: SeededClinic;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });
  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    await resetTenancyData(owner);
    a = await seedClinic(owner, 'clinic-a', [
      { email: 'a-owner@example.com', roles: ['owner'] },
      { email: 'a-admin@example.com', roles: ['clinic_admin'] },
      { email: 'a-doctor@example.com', roles: ['doctor'] },
      { email: 'a-nurse@example.com', roles: ['nurse'] },
      { email: 'a-recep@example.com', roles: ['receptionist'] },
    ]);
    b = await seedClinic(owner, 'clinic-b', [
      { email: 'b-owner@example.com', roles: ['owner'] },
    ]);
  });

  const http = () => request(app.getHttpServer());
  const as = (clinic: SeededClinic, email: string) =>
    bearer(clinic.members[email]!.userId, clinic.tenantId);
  const asOwnerA = () => as(a, 'a-owner@example.com');
  const asOwnerB = () => as(b, 'b-owner@example.com');
  const list = (token: string, query: object = {}) =>
    http().get(`${API}/services`).query(query).set('Authorization', token);
  const get = (token: string, id: string) =>
    http().get(`${API}/services/${id}`).set('Authorization', token);
  const create = (token: string, body: object) =>
    http().post(`${API}/services`).set('Authorization', token).send(body);
  const patch = (token: string, id: string, body: object) =>
    http()
      .patch(`${API}/services/${id}`)
      .set('Authorization', token)
      .send(body);
  const body = (extra: object = {}) => ({
    name: 'Consultation',
    defaultDurationMinutes: 30,
    ...extra,
  });
  const createdService = async (
    extra: object = {},
    token = asOwnerA(),
  ): Promise<{ id: string }> =>
    (await create(token, body(extra)).expect(201)).body.data;
  const fieldsOf = (responseBody: {
    error: { details?: { field: string }[] };
  }) => (responseBody.error.details ?? []).map((detail) => detail.field);
  const auditRows = (action: string) =>
    owner.auditLog.findMany({ where: { action } });

  describe('creating', () => {
    it('creates an active service with only the documented fields', async () => {
      const res = await create(
        asOwnerA(),
        body({ description: 'First visit', price: '500.00' }),
      ).expect(201);
      expect(Object.keys(res.body.data).sort()).toEqual(SERVICE_KEYS);
      expect(res.body.data).toMatchObject({
        name: 'Consultation',
        description: 'First visit',
        defaultDurationMinutes: 30,
        price: '500.00',
        currency: 'PHP',
        isActive: true,
      });
    });

    it.each([
      ['500', '500.00'],
      ['500.5', '500.50'],
      ['0', '0.00'],
      ['9999999999.99', '9999999999.99'],
    ])('stores price %s and returns %s', async (sent, returned) => {
      const res = await create(asOwnerA(), body({ price: sent })).expect(201);
      expect(res.body.data.price).toBe(returned);
    });

    it.each([{}, { price: null }])(
      'has no fixed price when sent %j',
      async (extra) => {
        const res = await create(asOwnerA(), body(extra)).expect(201);
        expect(res.body.data.price).toBeNull();
      },
    );

    it('trims the name and stores a blank description as null', async () => {
      const res = await create(
        asOwnerA(),
        body({ name: '  Follow-up  ', description: '   ' }),
      ).expect(201);
      expect(res.body.data).toMatchObject({
        name: 'Follow-up',
        description: null,
      });
    });

    it.each([5, 480])('accepts a duration of %i minutes', async (minutes) => {
      await create(
        asOwnerA(),
        body({ defaultDurationMinutes: minutes }),
      ).expect(201);
    });

    it.each([
      ['price', { price: 500 }],
      ['price', { price: '-1' }],
      ['price', { price: '1.005' }],
      ['price', { price: '1e3' }],
      ['price', { price: '12345678901' }],
      ['price', { price: '' }],
      ['price', { price: '1,000' }],
      ['defaultDurationMinutes', { defaultDurationMinutes: 4 }],
      ['defaultDurationMinutes', { defaultDurationMinutes: 481 }],
      ['defaultDurationMinutes', { defaultDurationMinutes: 10.5 }],
      ['defaultDurationMinutes', { defaultDurationMinutes: '30' }],
      ['defaultDurationMinutes', { defaultDurationMinutes: undefined }],
      ['name', { name: '   ' }],
      ['name', { name: undefined }],
      ['name', { name: 'x'.repeat(121) }],
      ['description', { description: 'x'.repeat(501) }],
      ['currency', { currency: 'USD' }],
      ['isActive', { isActive: false }],
      ['tenantId', { tenantId: MISSING }],
    ])('refuses an invalid %s: %j', async (field, extra) => {
      const res = await create(asOwnerA(), body(extra)).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(fieldsOf(res.body)).toContain(field);
      expect(await owner.service.count()).toBe(0);
    });

    it('is audited with the sent field names only', async () => {
      const created = await createdService({ price: '500.00' });
      const rows = await auditRows('service.created');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entityType: 'service',
        entityId: created.id,
        tenantId: a.tenantId,
      });
      expect(rows[0]!.changedFields).toEqual([
        'defaultDurationMinutes',
        'name',
        'price',
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/Consultation|500/);
    });
  });

  describe('unique names', () => {
    it.each(['Consultation', 'consultation', 'CONSULTATION', ' Consultation '])(
      'refuses a second "%s": 409 CONFLICT_UNIQUE',
      async (name) => {
        await createdService();
        const res = await create(asOwnerA(), body({ name })).expect(409);
        expect(res.body.error.code).toBe('CONFLICT_UNIQUE');
        expect(await owner.service.count()).toBe(1);
      },
    );

    it('refuses renaming onto another service, ignoring case', async () => {
      await createdService();
      const other = await createdService({ name: 'Follow-up' });
      const res = await patch(asOwnerA(), other.id, {
        name: 'consultation',
      }).expect(409);
      expect(res.body.error.code).toBe('CONFLICT_UNIQUE');
      expect(await auditRows('service.updated')).toHaveLength(0);
    });

    it('allows changing only the capitals of a name', async () => {
      const created = await createdService({ name: 'consultation' });
      const res = await patch(asOwnerA(), created.id, {
        name: 'Consultation',
      }).expect(200);
      expect(res.body.data.name).toBe('Consultation');
    });

    it('lets another clinic use the same name', async () => {
      await createdService();
      await createdService({}, asOwnerB());
    });
  });

  describe('listing', () => {
    beforeEach(async () => {
      await createdService({ name: 'gamma' });
      await createdService({ name: 'Alpha' });
      await createdService({ name: 'beta' });
      const retired = await createdService({ name: 'Delta' });
      await patch(asOwnerA(), retired.id, { isActive: false }).expect(200);
      await createdService({ name: 'Only in B' }, asOwnerB());
    });
    const names = (responseBody: { data: { name: string }[] }) =>
      responseBody.data.map((service) => service.name);

    it('shows active services of this clinic, by name ignoring case', async () => {
      const res = await list(asOwnerA()).expect(200);
      expect(names(res.body)).toEqual(['Alpha', 'beta', 'gamma']);
      expect(res.body.meta).toEqual({
        page: 1,
        pageSize: 20,
        totalItems: 3,
        totalPages: 1,
      });
    });

    it('includes inactive ones only when asked', async () => {
      const included = await list(asOwnerA(), { includeInactive: true }).expect(
        200,
      );
      expect(names(included.body)).toEqual(['Alpha', 'beta', 'Delta', 'gamma']);
      const excluded = await list(asOwnerA(), {
        includeInactive: false,
      }).expect(200);
      expect(names(excluded.body)).toEqual(['Alpha', 'beta', 'gamma']);
    });

    it('paginates', async () => {
      const res = await list(asOwnerA(), { page: 2, pageSize: 2 }).expect(200);
      expect(names(res.body)).toEqual(['gamma']);
      expect(res.body.meta).toEqual({
        page: 2,
        pageSize: 2,
        totalItems: 3,
        totalPages: 2,
      });
    });

    it.each([
      { pageSize: 101 },
      { page: 0 },
      { includeInactive: 'yes' },
      { q: 'a' },
    ])('refuses the query %j', async (query) => {
      const res = await list(asOwnerA(), query).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('reading and editing', () => {
    it('reads one service, inactive ones too', async () => {
      const created = await createdService();
      await patch(asOwnerA(), created.id, { isActive: false }).expect(200);
      const res = await get(asOwnerA(), created.id).expect(200);
      expect(res.body.data).toMatchObject({
        id: created.id,
        isActive: false,
      });
    });

    it('answers 404 for an unknown id and 400 for a malformed one', async () => {
      await get(asOwnerA(), MISSING).expect(404);
      await patch(asOwnerA(), MISSING, { name: 'x' }).expect(404);
      await get(asOwnerA(), 'not-a-uuid').expect(400);
    });

    it('changes the sent fields and audits only those that changed', async () => {
      const created = await createdService({ price: '500.00' });
      const res = await patch(asOwnerA(), created.id, {
        name: 'Consultation',
        defaultDurationMinutes: 45,
        price: '550',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        defaultDurationMinutes: 45,
        price: '550.00',
      });
      const rows = await auditRows('service.updated');
      expect(rows).toHaveLength(1);
      expect(rows[0]!.changedFields).toEqual([
        'defaultDurationMinutes',
        'price',
      ]);
      expect(JSON.stringify(rows)).not.toMatch(/Consultation|550/);
    });

    it('null clears the price and the description', async () => {
      const created = await createdService({
        price: '500',
        description: 'First visit',
      });
      const res = await patch(asOwnerA(), created.id, {
        price: null,
        description: null,
      }).expect(200);
      expect(res.body.data).toMatchObject({ price: null, description: null });
    });

    it('deactivates and reactivates', async () => {
      const created = await createdService();
      await patch(asOwnerA(), created.id, { isActive: false }).expect(200);
      const res = await patch(asOwnerA(), created.id, {
        isActive: true,
      }).expect(200);
      expect(res.body.data.isActive).toBe(true);
      const rows = await auditRows('service.updated');
      expect(rows.map((row) => row.changedFields)).toEqual([
        ['isActive'],
        ['isActive'],
      ]);
    });

    it.each([
      {},
      { name: 'Consultation', price: '500' },
      { price: '500.0', description: null, isActive: true },
    ])('writes no audit row when %j changes nothing', async (unchanged) => {
      const created = await createdService({ price: '500.00' });
      await patch(asOwnerA(), created.id, unchanged).expect(200);
      expect(await auditRows('service.updated')).toHaveLength(0);
    });

    it.each([
      { name: null },
      { name: '  ' },
      { defaultDurationMinutes: null },
      { defaultDurationMinutes: 481 },
      { isActive: null },
      { price: 10 },
      { currency: 'USD' },
    ])('refuses %j and changes nothing', async (invalid) => {
      const created = await createdService({ price: '500.00' });
      const before = await owner.service.findFirstOrThrow();
      const res = await patch(asOwnerA(), created.id, invalid).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(await owner.service.findFirstOrThrow()).toEqual(before);
    });
  });

  describe('isolation and permissions', () => {
    it('another clinic’s service is 404 and stays unchanged', async () => {
      const theirs = await createdService({}, asOwnerB());
      const before = await owner.service.findFirstOrThrow();
      await get(asOwnerA(), theirs.id).expect(404);
      await patch(asOwnerA(), theirs.id, { name: 'Taken over' }).expect(404);
      expect(await owner.service.findFirstOrThrow()).toEqual(before);
    });

    it.each(['a-doctor', 'a-nurse', 'a-recep'])(
      '%s may read but not change',
      async (account) => {
        const created = await createdService();
        const token = as(a, `${account}@example.com`);
        await list(token).expect(200);
        await get(token, created.id).expect(200);
        for (const attempt of [
          create(token, body({ name: 'Nope' })),
          patch(token, created.id, { name: 'Nope' }),
        ]) {
          const res = await attempt.expect(403);
          expect(res.body.error.code).toBe('FORBIDDEN');
        }
      },
    );

    it('a clinic admin may create and edit', async () => {
      const token = as(a, 'a-admin@example.com');
      const created = await createdService({}, token);
      await patch(token, created.id, { price: '1' }).expect(200);
    });

    it('requires sign-in', async () => {
      await http().get(`${API}/services`).expect(401);
    });
  });
});
