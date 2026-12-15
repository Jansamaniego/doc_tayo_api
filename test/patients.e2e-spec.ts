import { randomUUID } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { captureOutput } from './setup/capture-output.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import type { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { bearer } from './support/test-authenticator.js';
import {
  type StandardFixture,
  seedStandardFixture,
} from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';

/** Every key a patient response carries, and nothing else (no clinical data, no internal ids). */
const PATIENT_RESPONSE_KEYS = [
  'addressLine',
  'archiveReason',
  'archivedAt',
  'birthDate',
  'city',
  'createdAt',
  'email',
  'firstName',
  'guardianName',
  'guardianPhone',
  'id',
  'lastName',
  'middleName',
  'notes',
  'patientNumber',
  'phone',
  'province',
  'sex',
  'suffix',
  'updatedAt',
  'version',
];

/** Patients (plans/04 §6.1, §7.1, §7.2, §12.3), real PostgreSQL, no mocks. */
describe('patients (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let fx: StandardFixture;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({
      env: {
        LOG_LEVEL: 'debug',
        LOG_FORMAT: 'json',
        SWAGGER_ENABLED: 'true',
      },
    });
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });
  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    await resetTenancyData(owner);
    fx = await seedStandardFixture(owner);
  });

  const http = () => request(app.getHttpServer());
  const asOwnerA = () =>
    bearer(fx.a.members['a-owner@example.com']!.userId, fx.a.tenantId);
  const asReceptionistA = () =>
    bearer(fx.a.members['a-recep@example.com']!.userId, fx.a.tenantId);
  const asOwnerB = () =>
    bearer(fx.b.members['b-owner@example.com']!.userId, fx.b.tenantId);
  const asMInA = () => bearer(fx.m.userId, fx.a.tenantId);
  const asMInB = () => bearer(fx.m.userId, fx.b.tenantId);

  const register = (
    token: string,
    body: Record<string, unknown>,
    idempotencyKey?: string,
  ) => {
    const call = http().post(`${API}/patients`).set('Authorization', token);
    return (
      idempotencyKey ? call.set('Idempotency-Key', idempotencyKey) : call
    ).send(body);
  };
  const juan = {
    firstName: 'Juan',
    lastName: 'Dela Cruz',
    sex: 'male',
    birthDate: '1985-03-14',
    phone: '0917 123 4567',
  };
  /** Registers and returns the created patient (asserting success). */
  const create = async (
    token: string,
    body: Record<string, unknown>,
  ): Promise<{ id: string; patientNumber: string; version: number }> =>
    (await register(token, body).expect(201)).body.data;
  const get = (token: string, path: string) =>
    http().get(`${API}${path}`).set('Authorization', token);
  const patch = (token: string, id: string, body: Record<string, unknown>) =>
    http()
      .patch(`${API}/patients/${id}`)
      .set('Authorization', token)
      .send(body);
  const archive = (token: string, id: string, body: Record<string, unknown>) =>
    http()
      .post(`${API}/patients/${id}/archive`)
      .set('Authorization', token)
      .send(body);
  const unarchive = (
    token: string,
    id: string,
    body: Record<string, unknown>,
  ) =>
    http()
      .post(`${API}/patients/${id}/unarchive`)
      .set('Authorization', token)
      .send(body);
  const search = (token: string, query: Record<string, string | number>) =>
    http().get(`${API}/patients`).query(query).set('Authorization', token);
  const numbersOf = (body: { data: { patientNumber: string }[] }) =>
    body.data.map((patient) => patient.patientNumber);
  const namesOf = (body: { data: { firstName: string; lastName: string }[] }) =>
    body.data.map((patient) => `${patient.firstName} ${patient.lastName}`);
  const rowsOf = (tenantId: string) =>
    owner.patient.findMany({
      where: { tenantId },
      orderBy: { createdAt: 'asc' },
    });
  const fieldCodes = (body: {
    error: { details?: { field: string; code: string }[] };
  }) => {
    const out: Record<string, string[]> = {};
    for (const detail of body.error.details ?? [])
      (out[detail.field] ??= []).push(detail.code);
    return out;
  };

  describe('registering a patient', () => {
    it('creates the patient with the next number, version 1 and only the documented fields', async () => {
      const res = await register(asOwnerA(), juan).expect(201);

      expect(Object.keys(res.body)).toEqual(['data']);
      expect(Object.keys(res.body.data).sort()).toEqual(PATIENT_RESPONSE_KEYS);
      expect(res.body.data).toMatchObject({
        patientNumber: 'P-000001',
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        sex: 'male',
        birthDate: '1985-03-14',
        phone: '+639171234567',
        version: 1,
        archivedAt: null,
        archiveReason: null,
        middleName: null,
        email: null,
      });
      expect(res.body.data.id).toMatch(/^[0-9a-f-]{36}$/);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('defaults sex to unknown and needs only a first and last name', async () => {
      const res = await register(asOwnerA(), {
        firstName: 'Baby',
        lastName: 'Santos',
      }).expect(201);
      expect(res.body.data).toMatchObject({
        sex: 'unknown',
        birthDate: null,
        phone: null,
      });
    });

    it('numbers each clinic on its own: P-000001, P-000002, and Clinic B starts again', async () => {
      expect((await create(asOwnerA(), juan)).patientNumber).toBe('P-000001');
      expect(
        (await create(asOwnerA(), { ...juan, firstName: 'Ana' })).patientNumber,
      ).toBe('P-000002');
      expect((await create(asOwnerB(), juan)).patientNumber).toBe('P-000001');
    });

    it('twenty registrations at once get twenty distinct, consecutive numbers', async () => {
      const results = await Promise.all(
        Array.from({ length: 20 }, (_, index) =>
          register(asOwnerA(), { ...juan, firstName: `Patient${index}` }),
        ),
      );
      expect(results.map((res) => res.status)).toEqual(Array(20).fill(201));
      const numbers = results
        .map((res) => res.body.data.patientNumber as string)
        .sort();
      expect(numbers).toEqual(
        Array.from(
          { length: 20 },
          (_, index) => `P-${String(index + 1).padStart(6, '0')}`,
        ),
      );
    });

    it('a failed registration does not use up a number', async () => {
      await register(asOwnerA(), { firstName: '', lastName: 'X' }).expect(400);
      expect((await create(asOwnerA(), juan)).patientNumber).toBe('P-000001');
    });

    it('stores normalised values: phones in E.164, email lower-cased, text trimmed, blank optional text as null', async () => {
      const res = await register(asOwnerA(), {
        firstName: '  Juan  ',
        lastName: ' Dela Cruz ',
        middleName: '   ',
        phone: '(0917) 123-4567',
        guardianPhone: '639181234567',
        email: '  Juan@Example.COM ',
        city: '',
      }).expect(201);
      expect(res.body.data).toMatchObject({
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        middleName: null,
        phone: '+639171234567',
        guardianPhone: '+639181234567',
        email: 'juan@example.com',
        city: null,
      });
    });

    it('records who registered the patient, in their own clinic', async () => {
      const created = await create(asReceptionistA(), juan);
      const row = await owner.patient.findUniqueOrThrow({
        where: { id: created.id },
      });
      const receptionist = fx.a.members['a-recep@example.com']!;
      expect(row.tenantId).toBe(fx.a.tenantId);
      expect(row.createdByMembershipId).toBe(receptionist.membershipId);
      expect(row.updatedByMembershipId).toBe(receptionist.membershipId);
    });

    describe('validation', () => {
      it.each([
        ['a blank first name', { firstName: '   ' }, 'firstName', 'REQUIRED'],
        [
          'a missing last name',
          { lastName: undefined },
          'lastName',
          'REQUIRED',
        ],
        [
          'a first name over 80 characters',
          { firstName: 'x'.repeat(81) },
          'firstName',
          'TOO_LONG',
        ],
        [
          'a birth date in the future',
          { birthDate: '2999-01-01' },
          'birthDate',
          'OUT_OF_RANGE',
        ],
        [
          'a birth date before 1900',
          { birthDate: '1899-12-31' },
          'birthDate',
          'OUT_OF_RANGE',
        ],
        [
          'an impossible birth date',
          { birthDate: '2020-02-30' },
          'birthDate',
          'INVALID_VALUE',
        ],
        [
          'a birth date in another format',
          { birthDate: '14/03/1985' },
          'birthDate',
          'INVALID_FORMAT',
        ],
        [
          'a phone that is not a number',
          { phone: '12345' },
          'phone',
          'INVALID_FORMAT',
        ],
        [
          'a guardian phone that is not a number',
          { guardianPhone: 'call me' },
          'guardianPhone',
          'INVALID_FORMAT',
        ],
        [
          'an invalid email',
          { email: 'not-an-email' },
          'email',
          'INVALID_FORMAT',
        ],
        ['an unknown sex', { sex: 'other' }, 'sex', 'INVALID_VALUE'],
        [
          'notes over 2000 characters',
          { notes: 'a'.repeat(2001) },
          'notes',
          'TOO_LONG',
        ],
        [
          'allergies (moved to the clinical summary, plans/04-clinical-history H3)',
          { allergies: 'Penicillin' },
          'allergies',
          'UNKNOWN_FIELD',
        ],
        [
          'a number instead of text',
          { firstName: 12345 },
          'firstName',
          'INVALID_TYPE',
        ],
      ])('refuses %s', async (_label, override, field, code) => {
        const res = await register(asOwnerA(), { ...juan, ...override }).expect(
          400,
        );
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(fieldCodes(res.body)[field]).toContain(code);
        expect(await rowsOf(fx.a.tenantId)).toHaveLength(0);
      });

      it('accepts today as a birth date, a Manila "today" that is already tomorrow in UTC included', async () => {
        const tomorrowUtc = new Date(Date.now() + 24 * 3600 * 1000)
          .toISOString()
          .slice(0, 10);
        await register(asOwnerA(), { ...juan, birthDate: tomorrowUtc }).expect(
          201,
        );
      });
    });

    describe('mass assignment: these can never be set through the body', () => {
      it.each([
        'id',
        'tenantId',
        'patientNumber',
        'version',
        'archivedAt',
        'archiveReason',
        'createdByMembershipId',
        'updatedByMembershipId',
        'createdAt',
        'searchName',
      ])(
        '%s is refused as an unknown field and nothing is created',
        async (field) => {
          const res = await register(asOwnerA(), {
            ...juan,
            [field]: field === 'version' ? 7 : MISSING,
          }).expect(400);
          expect(fieldCodes(res.body)[field]).toContain('UNKNOWN_FIELD');
          expect(await rowsOf(fx.a.tenantId)).toHaveLength(0);
        },
      );
    });

    it('is audited with field names only, never values', async () => {
      const created = await create(asOwnerA(), {
        ...juan,
        notes: 'prefers Tagalog',
      });
      const entries = await owner.auditLog.findMany({
        where: { entityType: 'patient' },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        action: 'patient.registered',
        tenantId: fx.a.tenantId,
        entityId: created.id,
        actorUserId: fx.a.members['a-owner@example.com']!.userId,
      });
      expect(entries[0]!.changedFields).toEqual(
        ['birthDate', 'firstName', 'lastName', 'notes', 'phone', 'sex'].sort(),
      );
      const everything = JSON.stringify(entries);
      for (const value of ['Juan', 'Dela Cruz', 'Tagalog', '1985', '0917']) {
        expect(everything).not.toContain(value);
      }
    });

    it('needs a signed-in user', async () => {
      await http().post(`${API}/patients`).send(juan).expect(401);
    });
  });

  describe('reading one patient', () => {
    it('returns the patient with the documented fields', async () => {
      const created = await create(asOwnerA(), juan);
      const res = await get(
        asReceptionistA(),
        `/patients/${created.id}`,
      ).expect(200);
      expect(Object.keys(res.body.data).sort()).toEqual(PATIENT_RESPONSE_KEYS);
      expect(res.body.data.id).toBe(created.id);
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('another clinic’s patient looks like a patient that does not exist', async () => {
      const inB = await create(asOwnerB(), juan);
      const foreign = await get(asOwnerA(), `/patients/${inB.id}`).expect(404);
      const unknown = await get(asOwnerA(), `/patients/${MISSING}`).expect(404);
      expect(foreign.body.error.code).toBe('NOT_FOUND');
      expect(foreign.body.error).toMatchObject({
        status: unknown.body.error.status,
        code: unknown.body.error.code,
        message: unknown.body.error.message,
      });
    });

    it('a malformed id is a validation error, not a server error', async () => {
      const res = await get(asOwnerA(), '/patients/not-a-uuid').expect(400);
      expect(fieldCodes(res.body)['patientId']).toContain('INVALID_FORMAT');
    });
  });

  describe('editing a patient (optimistic locking)', () => {
    it('changes the fields, bumps the version and records who changed it', async () => {
      const created = await create(asOwnerA(), juan);
      const res = await patch(asReceptionistA(), created.id, {
        version: 1,
        lastName: 'Reyes',
        phone: '09181234567',
        city: 'Quezon City',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        lastName: 'Reyes',
        phone: '+639181234567',
        city: 'Quezon City',
        firstName: 'Juan',
        version: 2,
      });
      const row = await owner.patient.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row.updatedByMembershipId).toBe(
        fx.a.members['a-recep@example.com']!.membershipId,
      );
      expect(row.createdByMembershipId).toBe(
        fx.a.members['a-owner@example.com']!.membershipId,
      );
    });

    it('is audited with the names of the fields that really changed', async () => {
      const created = await create(asOwnerA(), juan);
      await patch(asOwnerA(), created.id, {
        version: 1,
        lastName: 'Reyes',
        firstName: 'Juan', // unchanged: not listed
      }).expect(200);
      const entries = await owner.auditLog.findMany({
        where: { action: 'patient.updated' },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]!.changedFields).toEqual(['lastName']);
      expect(JSON.stringify(entries)).not.toContain('Reyes');
    });

    it('requires the version', async () => {
      const created = await create(asOwnerA(), juan);
      const res = await patch(asOwnerA(), created.id, {
        lastName: 'Reyes',
      }).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toContain('version');
    });

    it.each([0, -1, 1.5, '2'])('refuses the version %j', async (version) => {
      const created = await create(asOwnerA(), juan);
      await patch(asOwnerA(), created.id, { version, lastName: 'R' }).expect(
        400,
      );
    });

    it('a stale version is 409 VERSION_CONFLICT and changes nothing', async () => {
      const created = await create(asOwnerA(), juan);
      await patch(asOwnerA(), created.id, { version: 1, city: 'A' }).expect(
        200,
      );
      const res = await patch(asReceptionistA(), created.id, {
        version: 1,
        city: 'B',
      }).expect(409);
      expect(res.body.error).toMatchObject({
        status: 409,
        code: 'VERSION_CONFLICT',
      });
      const row = await owner.patient.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row).toMatchObject({ city: 'A', version: 2 });
    });

    it('two edits with the same version at once: exactly one wins', async () => {
      const created = await create(asOwnerA(), juan);
      const results = await Promise.all([
        patch(asOwnerA(), created.id, { version: 1, city: 'First' }),
        patch(asReceptionistA(), created.id, { version: 1, city: 'Second' }),
      ]);
      expect(results.map((res) => res.status).sort((a, b) => a - b)).toEqual([
        200, 409,
      ]);
      const row = await owner.patient.findUniqueOrThrow({
        where: { id: created.id },
      });
      expect(row.version).toBe(2);
    });

    it('a patch that changes nothing keeps the version and writes no audit entry', async () => {
      const created = await create(asOwnerA(), juan);
      const res = await patch(asOwnerA(), created.id, {
        version: 1,
        firstName: 'Juan',
        phone: '+63 917 123 4567', // the same number, written differently
      }).expect(200);
      expect(res.body.data.version).toBe(1);
      expect(
        await owner.auditLog.count({ where: { action: 'patient.updated' } }),
      ).toBe(0);
    });

    it('a patch that changes nothing but carries a stale version is still a conflict', async () => {
      const created = await create(asOwnerA(), juan);
      await patch(asOwnerA(), created.id, { version: 1, city: 'A' }).expect(
        200,
      );
      await patch(asOwnerA(), created.id, { version: 1, city: 'A' }).expect(
        409,
      );
    });

    it('null clears an optional field; a required name cannot be cleared', async () => {
      const created = await create(asOwnerA(), {
        ...juan,
        email: 'juan@example.com',
      });
      const cleared = await patch(asOwnerA(), created.id, {
        version: 1,
        email: null,
        phone: null,
      }).expect(200);
      expect(cleared.body.data).toMatchObject({ email: null, phone: null });
      const refused = await patch(asOwnerA(), created.id, {
        version: 2,
        firstName: null,
      }).expect(400);
      expect(Object.keys(fieldCodes(refused.body))).toContain('firstName');
    });

    it.each([
      'id',
      'tenantId',
      'patientNumber',
      'archivedAt',
      'archiveReason',
      'createdByMembershipId',
      'updatedByMembershipId',
      // Moved to the clinical summary (plans/04-clinical-history H3).
      'allergies',
    ])('%s cannot be changed through an edit', async (field) => {
      const created = await create(asOwnerA(), juan);
      const res = await patch(asOwnerA(), created.id, {
        version: 1,
        [field]: MISSING,
      }).expect(400);
      expect(fieldCodes(res.body)[field]).toContain('UNKNOWN_FIELD');
    });

    it('an archived patient’s details can still be corrected', async () => {
      const created = await create(asOwnerA(), juan);
      await archive(asOwnerA(), created.id, {
        version: 1,
        reason: 'moved abroad',
      }).expect(200);
      await patch(asOwnerA(), created.id, { version: 2, city: 'Cebu' }).expect(
        200,
      );
    });
  });

  describe('archiving and unarchiving', () => {
    it('archives with a reason, bumps the version and audits it', async () => {
      const created = await create(asOwnerA(), juan);
      const res = await archive(asReceptionistA(), created.id, {
        version: 1,
        reason: 'Duplicate record',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        archiveReason: 'Duplicate record',
        version: 2,
      });
      expect(res.body.data.archivedAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
      const entries = await owner.auditLog.findMany({
        where: { action: 'patient.archived' },
      });
      expect(entries).toHaveLength(1);
      expect(JSON.stringify(entries)).not.toContain('Duplicate record');
    });

    it('unarchives, clearing the date and the reason', async () => {
      const created = await create(asOwnerA(), juan);
      await archive(asOwnerA(), created.id, { version: 1, reason: 'x' }).expect(
        200,
      );
      const res = await unarchive(asOwnerA(), created.id, {
        version: 2,
      }).expect(200);
      expect(res.body.data).toMatchObject({
        archivedAt: null,
        archiveReason: null,
        version: 3,
      });
      expect(
        await owner.auditLog.count({ where: { action: 'patient.unarchived' } }),
      ).toBe(1);
    });

    it.each([
      ['no reason', { version: 1 }],
      ['a blank reason', { version: 1, reason: '   ' }],
      ['a reason over 200 characters', { version: 1, reason: 'r'.repeat(201) }],
      ['no version', { reason: 'x' }],
    ])('archiving with %s is refused', async (_label, body) => {
      const created = await create(asOwnerA(), juan);
      await archive(asOwnerA(), created.id, body).expect(400);
      expect(
        (await owner.patient.findUniqueOrThrow({ where: { id: created.id } }))
          .archivedAt,
      ).toBeNull();
    });

    it('archiving an archived patient, or unarchiving an active one, is 409 CONFLICT', async () => {
      const created = await create(asOwnerA(), juan);
      const alreadyActive = await unarchive(asOwnerA(), created.id, {
        version: 1,
      }).expect(409);
      expect(alreadyActive.body.error.code).toBe('CONFLICT');
      await archive(asOwnerA(), created.id, { version: 1, reason: 'x' }).expect(
        200,
      );
      const alreadyArchived = await archive(asOwnerA(), created.id, {
        version: 2,
        reason: 'y',
      }).expect(409);
      expect(alreadyArchived.body.error.code).toBe('CONFLICT');
    });

    it('a stale version is VERSION_CONFLICT', async () => {
      const created = await create(asOwnerA(), juan);
      await patch(asOwnerA(), created.id, { version: 1, city: 'A' }).expect(
        200,
      );
      const res = await archive(asOwnerA(), created.id, {
        version: 1,
        reason: 'x',
      }).expect(409);
      expect(res.body.error.code).toBe('VERSION_CONFLICT');
    });

    it('an archived patient can still be read by id', async () => {
      const created = await create(asOwnerA(), juan);
      await archive(asOwnerA(), created.id, { version: 1, reason: 'x' }).expect(
        200,
      );
      const res = await get(asOwnerA(), `/patients/${created.id}`).expect(200);
      expect(res.body.data.archivedAt).not.toBeNull();
    });
  });

  describe('listing and searching', () => {
    beforeEach(async () => {
      for (const body of [
        {
          firstName: 'Juan',
          lastName: 'Dela Cruz',
          phone: '09171234567',
          birthDate: '1985-03-14',
        },
        { firstName: 'José', lastName: 'Peña', phone: '09181112222' },
        { firstName: 'Maria', lastName: 'Santos', phone: '09193334444' },
        { firstName: 'Mario', lastName: 'Santiago' },
        { firstName: 'Ana', lastName: 'Bautista' },
      ]) {
        await create(asOwnerA(), body);
      }
      // Clinic B has lookalikes: none of them may ever appear for Clinic A.
      await create(asOwnerB(), {
        firstName: 'Juan',
        lastName: 'Dela Cruz',
        phone: '09171234567',
      });
      await create(asOwnerB(), { firstName: 'Maria', lastName: 'Santos' });
    });

    it('without q: everyone in this clinic by last name, with page meta', async () => {
      const res = await search(asOwnerA(), {}).expect(200);
      expect(namesOf(res.body)).toEqual([
        'Ana Bautista',
        'Juan Dela Cruz',
        'José Peña',
        'Mario Santiago',
        'Maria Santos',
      ]);
      expect(res.body.meta).toEqual({
        page: 1,
        pageSize: 20,
        totalItems: 5,
        totalPages: 1,
      });
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('pages the results', async () => {
      const first = await search(asOwnerA(), { page: 1, pageSize: 2 }).expect(
        200,
      );
      const third = await search(asOwnerA(), { page: 3, pageSize: 2 }).expect(
        200,
      );
      expect(first.body.data).toHaveLength(2);
      expect(third.body.data).toHaveLength(1);
      expect(first.body.meta).toMatchObject({ totalItems: 5, totalPages: 3 });
    });

    it.each([{ pageSize: 101 }, { pageSize: 0 }, { page: 0 }, { page: 'x' }])(
      'refuses the paging %j',
      async (query) => {
        await search(
          asOwnerA(),
          query as unknown as Record<string, string>,
        ).expect(400);
      },
    );

    it('finds a misspelled name ("Dela Crus")', async () => {
      const res = await search(asOwnerA(), { q: 'Dela Crus' }).expect(200);
      expect(namesOf(res.body)).toContain('Juan Dela Cruz');
    });

    it('ignores accents in both directions', async () => {
      expect(
        namesOf(
          (await search(asOwnerA(), { q: 'jose pena' }).expect(200)).body,
        ),
      ).toEqual(['José Peña']);
      expect(
        namesOf(
          (await search(asOwnerA(), { q: 'JOSÉ PEÑA' }).expect(200)).body,
        ),
      ).toEqual(['José Peña']);
    });

    it('finds by the start of a name, and the best match comes first', async () => {
      const byPrefix = await search(asOwnerA(), { q: 'dela' }).expect(200);
      expect(namesOf(byPrefix.body)).toEqual(['Juan Dela Cruz']);
      // Any word of the name can start the search, not only the first name.
      const byLastWord = await search(asOwnerA(), { q: 'cruz' }).expect(200);
      expect(namesOf(byLastWord.body)).toEqual(['Juan Dela Cruz']);
      const ranked = await search(asOwnerA(), { q: 'Maria Santos' }).expect(
        200,
      );
      expect(namesOf(ranked.body)[0]).toBe('Maria Santos');
    });

    // Regression: the search text once lost every "s" before matching
    // ('\s+' in a tagged template reaches SQL as 's+').
    it.each(['sant', 'Santos', 'maria  sant'])(
      'keeps the letter s in the search text (%j finds Maria Santos)',
      async (q) => {
        const res = await search(asOwnerA(), { q }).expect(200);
        expect(namesOf(res.body)[0]).toBe('Maria Santos');
      },
    );

    it.each(['P-000002', 'p-2', 'P000002', ' p-0002 '])(
      'finds one patient by the number %j',
      async (q) => {
        const res = await search(asOwnerA(), { q }).expect(200);
        expect(numbersOf(res.body)).toEqual(['P-000002']);
        expect(namesOf(res.body)).toEqual(['José Peña']);
      },
    );

    it.each([
      '09171234567',
      '0917 123 4567',
      '+63 917 123 4567',
      '639171234567',
    ])('finds one patient by the phone %j in any format', async (q) => {
      const res = await search(asOwnerA(), { q }).expect(200);
      expect(namesOf(res.body)).toEqual(['Juan Dela Cruz']);
      // Clinic B has the same number: it must not show up.
      expect(res.body.meta.totalItems).toBe(1);
    });

    it('an unknown number or phone finds nobody', async () => {
      expect(
        (await search(asOwnerA(), { q: 'P-999999' }).expect(200)).body.data,
      ).toEqual([]);
      expect(
        (await search(asOwnerA(), { q: '09999999999' }).expect(200)).body.data,
      ).toEqual([]);
    });

    it('never returns another clinic’s patients, by name, number or phone', async () => {
      for (const q of ['Juan', 'Maria Santos', 'P-000001', '09171234567']) {
        const res = await search(asOwnerA(), { q }).expect(200);
        const ids = res.body.data.map((p: { id: string }) => p.id);
        const foreign = await owner.patient.findMany({
          where: { tenantId: fx.b.tenantId },
          select: { id: true },
        });
        for (const { id } of foreign) expect(ids).not.toContain(id);
      }
      const asB = await search(asOwnerB(), { q: 'Maria' }).expect(200);
      expect(asB.body.meta.totalItems).toBe(1);
    });

    it('search characters are plain text: % and _ do not match everything', async () => {
      for (const q of ['%', '_', '%%%', '\\', 'ju%', '_uan']) {
        const res = await search(asOwnerA(), { q }).expect(200);
        expect(res.body.data).toEqual([]);
      }
    });

    it('a blank q is the same as no q; a very long q is refused', async () => {
      expect(
        (await search(asOwnerA(), { q: '   ' }).expect(200)).body.meta
          .totalItems,
      ).toBe(5);
      await search(asOwnerA(), { q: 'x'.repeat(101) }).expect(400);
    });

    it('hides archived patients unless asked, in the plain list and in every kind of search', async () => {
      const maria = (await search(asOwnerA(), { q: 'Maria Santos' })).body
        .data[0];
      await archive(asOwnerA(), maria.id, { version: 1, reason: 'x' }).expect(
        200,
      );

      expect(
        namesOf((await search(asOwnerA(), {}).expect(200)).body),
      ).not.toContain('Maria Santos');
      // A name search is fuzzy (Mario Santiago still resembles Maria Santos), so
      // only check that the archived Maria is gone; a number or phone is exact.
      expect(
        namesOf(
          (await search(asOwnerA(), { q: 'Maria Santos' }).expect(200)).body,
        ),
      ).not.toContain('Maria Santos');
      for (const q of [maria.patientNumber, '09193334444']) {
        expect((await search(asOwnerA(), { q }).expect(200)).body.data).toEqual(
          [],
        );
      }
      for (const q of ['Maria Santos', maria.patientNumber, '09193334444']) {
        const shown = await search(asOwnerA(), {
          q,
          includeArchived: 'true',
        }).expect(200);
        expect(namesOf(shown.body)).toContain('Maria Santos');
      }
      expect(
        (await search(asOwnerA(), { includeArchived: 'true' }).expect(200)).body
          .meta.totalItems,
      ).toBe(5);
    });

    it('is the same for every role that can read patients, and user M sees only the active clinic', async () => {
      expect(
        (await search(asReceptionistA(), {}).expect(200)).body.meta.totalItems,
      ).toBe(5);
      expect(
        (await search(asMInA(), {}).expect(200)).body.meta.totalItems,
      ).toBe(5);
      expect(
        (await search(asMInB(), {}).expect(200)).body.meta.totalItems,
      ).toBe(2);
    });

    it('search text and patient names never appear in the logs', async () => {
      const capture = captureOutput();
      try {
        await register(asOwnerA(), {
          firstName: 'Zebulonlogtest',
          lastName: 'Quillfeather',
          phone: '09175550199',
          notes: 'penicillin-secret',
        }).expect(201);
        await search(asOwnerA(), { q: 'Zebulonlogtest Quillfeather' }).expect(
          200,
        );
        await search(asOwnerA(), { q: '09175550199' }).expect(200);
        await register(asOwnerA(), {
          firstName: 'Bad',
          lastName: 'Quillfeather',
          birthDate: 'not-a-date',
        }).expect(400);
      } finally {
        capture.restore();
      }
      const logs = capture.text();
      expect(logs).toContain('request completed'); // logging really was on
      for (const secret of [
        'Zebulonlogtest',
        'Quillfeather',
        '09175550199',
        '9175550199',
        'penicillin-secret',
      ]) {
        expect(logs).not.toContain(secret);
      }
    });
  });

  describe('possible duplicates', () => {
    const duplicates = (token: string, query: Record<string, string>) =>
      http()
        .get(`${API}/patients/possible-duplicates`)
        .query(query)
        .set('Authorization', token);

    beforeEach(async () => {
      await create(asOwnerA(), {
        firstName: 'Maria',
        lastName: 'Santos',
        birthDate: '1990-05-01',
        phone: '09171234567',
      });
      await create(asOwnerA(), {
        firstName: 'Pedro',
        lastName: 'Reyes',
        birthDate: '1970-01-01',
      });
      await create(asOwnerB(), {
        firstName: 'Maria',
        lastName: 'Santos',
        birthDate: '1990-05-01',
        phone: '09171234567',
      });
    });

    it('same phone, whatever the name', async () => {
      const res = await duplicates(asOwnerA(), {
        firstName: 'Someone',
        lastName: 'Else',
        phone: '0917-123-4567',
      }).expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({
        reason: 'same_phone',
        patient: { firstName: 'Maria', lastName: 'Santos' },
      });
      expect(Object.keys(res.body.data[0].patient).sort()).toEqual(
        PATIENT_RESPONSE_KEYS,
      );
    });

    it('a similar name on the same birth date', async () => {
      const res = await duplicates(asOwnerA(), {
        firstName: 'Mria',
        lastName: 'Santos',
        birthDate: '1990-05-01',
      }).expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].reason).toBe('similar_name_same_birth_date');
    });

    // Regression: the letter s was dropped from the name before comparing.
    it('finds a name full of s: the same name on the same birth date', async () => {
      await create(asOwnerA(), {
        firstName: 'Jesus',
        lastName: 'Sisson',
        birthDate: '1985-03-03',
      });
      const res = await duplicates(asOwnerA(), {
        firstName: 'Jesus',
        lastName: 'Sisson',
        birthDate: '1985-03-03',
      }).expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0]).toMatchObject({
        reason: 'similar_name_same_birth_date',
        patient: { firstName: 'Jesus', lastName: 'Sisson' },
      });
    });

    it('the same name on another birth date is a different person', async () => {
      const res = await duplicates(asOwnerA(), {
        firstName: 'Maria',
        lastName: 'Santos',
        birthDate: '1991-05-01',
      }).expect(200);
      expect(res.body.data).toEqual([]);
    });

    it('a similar birth date with a different name is a different person', async () => {
      const res = await duplicates(asOwnerA(), {
        firstName: 'Zacarias',
        lastName: 'Villanueva',
        birthDate: '1990-05-01',
      }).expect(200);
      expect(res.body.data).toEqual([]);
    });

    it('a phone match wins over a name match, and the person is listed once', async () => {
      const res = await duplicates(asOwnerA(), {
        firstName: 'Maria',
        lastName: 'Santos',
        birthDate: '1990-05-01',
        phone: '09171234567',
      }).expect(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].reason).toBe('same_phone');
    });

    it('nothing to compare means no candidates, not an error', async () => {
      expect((await duplicates(asOwnerA(), {}).expect(200)).body.data).toEqual(
        [],
      );
      expect(
        (await duplicates(asOwnerA(), { firstName: 'Maria' }).expect(200)).body
          .data,
      ).toEqual([]);
    });

    it('lists archived patients too (a re-registration is the likeliest duplicate)', async () => {
      const [maria] = (await search(asOwnerA(), { q: 'Maria' })).body.data;
      await archive(asOwnerA(), maria.id, { version: 1, reason: 'x' }).expect(
        200,
      );
      const res = await duplicates(asOwnerA(), { phone: '09171234567' }).expect(
        200,
      );
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].patient.archivedAt).not.toBeNull();
    });

    it('returns at most five candidates', async () => {
      for (let index = 0; index < 7; index++) {
        await create(asOwnerA(), {
          firstName: `Copy${index}`,
          lastName: 'Same',
          phone: '09175559999',
        });
      }
      const res = await duplicates(asOwnerA(), { phone: '09175559999' }).expect(
        200,
      );
      expect(res.body.data).toHaveLength(5);
    });

    it('never looks into another clinic', async () => {
      const res = await duplicates(asOwnerB(), {
        firstName: 'Maria',
        lastName: 'Santos',
        birthDate: '1990-05-01',
        phone: '09171234567',
      }).expect(200);
      expect(res.body.data).toHaveLength(1);
      const foreign = await owner.patient.findMany({
        where: { tenantId: fx.a.tenantId },
        select: { id: true },
      });
      expect(foreign.map((p) => p.id)).not.toContain(
        res.body.data[0].patient.id,
      );
    });

    it('is never an obstacle: registering the duplicate still works', async () => {
      await register(asOwnerA(), {
        firstName: 'Maria',
        lastName: 'Santos',
        birthDate: '1990-05-01',
        phone: '09171234567',
      }).expect(201);
    });

    it('is not mistaken for a patient id (route order)', async () => {
      await duplicates(asOwnerA(), {}).expect(200);
    });
  });

  describe('Idempotency-Key (plans/04 §7.5)', () => {
    it('the same key twice: one patient and the same 201 body', async () => {
      const key = randomUUID();
      const first = await register(asOwnerA(), juan, key).expect(201);
      const second = await register(asOwnerA(), juan, key).expect(201);
      expect(second.body).toEqual(first.body);
      expect(await rowsOf(fx.a.tenantId)).toHaveLength(1);
      expect(first.body.data.patientNumber).toBe('P-000001');
      // The next registration continues from there: the retry used no number.
      expect((await create(asOwnerA(), juan)).patientNumber).toBe('P-000002');
    });

    it('the same key with a different body is 422 IDEMPOTENCY_KEY_REUSED', async () => {
      const key = randomUUID();
      await register(asOwnerA(), juan, key).expect(201);
      const res = await register(
        asOwnerA(),
        { ...juan, firstName: 'Pedro' },
        key,
      ).expect(422);
      expect(res.body.error.code).toBe('IDEMPOTENCY_KEY_REUSED');
      expect(await rowsOf(fx.a.tenantId)).toHaveLength(1);
    });

    it('five identical requests at once create exactly one patient', async () => {
      const key = randomUUID();
      const results = await Promise.all(
        Array.from({ length: 5 }, () => register(asOwnerA(), juan, key)),
      );
      expect(await rowsOf(fx.a.tenantId)).toHaveLength(1);
      for (const res of results) expect([201, 409]).toContain(res.status);
      expect(results.some((res) => res.status === 201)).toBe(true);
    });

    it('a request that failed validation is not remembered: the corrected retry works', async () => {
      const key = randomUUID();
      await register(asOwnerA(), { firstName: '', lastName: 'X' }, key).expect(
        400,
      );
      await register(asOwnerA(), juan, key).expect(201);
    });

    it('another clinic using the same key is independent', async () => {
      const key = randomUUID();
      await register(asOwnerA(), juan, key).expect(201);
      await register(asOwnerB(), juan, key).expect(201);
      expect(await rowsOf(fx.a.tenantId)).toHaveLength(1);
      expect(await rowsOf(fx.b.tenantId)).toHaveLength(1);
    });

    it('without a key two identical registrations make two patients (it is optional)', async () => {
      await register(asOwnerA(), juan).expect(201);
      await register(asOwnerA(), juan).expect(201);
      expect(await rowsOf(fx.a.tenantId)).toHaveLength(2);
    });

    it('the contract documents the optional Idempotency-Key header on registration', async () => {
      const doc = (await http().get('/api/docs-json').expect(200)).body as {
        paths: Record<
          string,
          Record<string, { parameters?: { name: string; in: string }[] }>
        >;
      };
      const parameters = doc.paths[`${API}/patients`]?.post?.parameters ?? [];
      expect(
        parameters.some(
          (parameter) =>
            parameter.in === 'header' && parameter.name === 'Idempotency-Key',
        ),
      ).toBe(true);
    });
  });

  describe('isolation: Clinic B’s patient from Clinic A’s side', () => {
    it.each([
      ['GET /patients/:id', (id: string) => get(asOwnerA(), `/patients/${id}`)],
      [
        'PATCH /patients/:id',
        (id: string) => patch(asOwnerA(), id, { version: 1, city: 'Hacked' }),
      ],
      [
        'POST /patients/:id/archive',
        (id: string) => archive(asOwnerA(), id, { version: 1, reason: 'x' }),
      ],
      [
        'POST /patients/:id/unarchive',
        (id: string) => unarchive(asOwnerA(), id, { version: 1 }),
      ],
    ])('%s answers 404 and changes nothing', async (_route, call) => {
      const inB = await create(asOwnerB(), juan);
      const before = await owner.patient.findUniqueOrThrow({
        where: { id: inB.id },
      });
      const res = await call(inB.id).expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      const after = await owner.patient.findUniqueOrThrow({
        where: { id: inB.id },
      });
      expect(after).toEqual(before);
      expect(
        await owner.auditLog.count({
          where: {
            tenantId: fx.b.tenantId,
            action: { not: 'patient.registered' },
          },
        }),
      ).toBe(0);
    });

    it('the same user in two clinics sees only the active clinic’s patients and numbers', async () => {
      const inA = await create(asMInA(), { ...juan, firstName: 'InA' });
      const inB = await create(asMInB(), { ...juan, firstName: 'InB' });
      expect(inA.patientNumber).toBe('P-000001');
      expect(inB.patientNumber).toBe('P-000001');
      await get(asMInA(), `/patients/${inB.id}`).expect(404);
      await get(asMInB(), `/patients/${inA.id}`).expect(404);
    });
  });
});
