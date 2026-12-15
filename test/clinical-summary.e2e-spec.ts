import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { captureOutput } from './setup/capture-output.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import type { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { bearer } from './support/test-authenticator.js';
import { TestClock } from './support/test-clock.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';
/** Tuesday 15 December 2026, 09:00 in Manila. */
const NOW = '2026-12-15T01:00:00.000Z';

interface Clinic extends SeededClinic {
  patientId: string;
  otherPatientId: string;
}

interface EntryBody {
  id: string;
  status: string;
  statusReason: string | null;
  version: number;
  recordedBy: { membershipId: string; fullName: string };
  createdAt: string;
  [field: string]: unknown;
}

interface SummaryBody {
  patientId: string;
  allergyState: 'has_allergies' | 'no_known_allergies' | 'not_assessed';
  noKnownAllergiesAt: string | null;
  allergies: EntryBody[];
  conditions: EntryBody[];
  medications: EntryBody[];
  history: EntryBody[];
}

const PENICILLIN = {
  substance: 'Penicillin',
  category: 'medication',
  reaction: 'Hives',
  severity: 'severe',
  onset: '2015',
};
const DIABETES = {
  description: 'Type 2 diabetes mellitus',
  icd10Code: 'e11.9',
  onset: '2018-03',
};
const METFORMIN = {
  genericName: 'Metformin',
  brandName: 'Glucophage',
  strength: '500 mg',
  instructions: 'One tablet twice a day with meals',
  startedOn: '2018-04',
};
const APPENDECTOMY = {
  category: 'surgery',
  description: 'Appendectomy',
  occurredOn: '2009-07-14',
};

/** The clinical summary, sub-phase 5.4a (plans/04-clinical-history.md §11), real PostgreSQL. */
describe('clinical summary (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  const clock = new TestClock(new Date(NOW));
  let a: Clinic;
  let b: Clinic;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({
      clock,
      env: { LOG_LEVEL: 'log', LOG_FORMAT: 'json' },
    });
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });

  async function seedSummaryClinic(
    slug: string,
    members: Parameters<typeof seedClinic>[2],
  ): Promise<Clinic> {
    const clinic = await seedClinic(owner, slug, members);
    const { membershipId } = Object.values(clinic.members)[0]!;
    const createPatient = async (patientNumber: string, lastName: string) =>
      (
        await owner.patient.create({
          data: {
            tenantId: clinic.tenantId,
            patientNumber,
            firstName: 'Juana',
            lastName,
            createdByMembershipId: membershipId,
            updatedByMembershipId: membershipId,
          },
        })
      ).id;
    return {
      ...clinic,
      patientId: await createPatient('P-000001', 'Cruz'),
      otherPatientId: await createPatient('P-000002', 'Reyes'),
    };
  }

  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    clock.setTime(NOW);
    await resetTenancyData(owner);
    a = await seedSummaryClinic('clinic-a', [
      { email: 'a-owner@example.com', roles: ['owner'] },
      { email: 'a-admin@example.com', roles: ['clinic_admin'] },
      { email: 'a-doctor@example.com', roles: ['doctor'] },
      { email: 'a-nurse@example.com', roles: ['nurse'] },
      { email: 'a-recep@example.com', roles: ['receptionist'] },
    ]);
    b = await seedSummaryClinic('clinic-b', [
      { email: 'b-owner@example.com', roles: ['owner'] },
      { email: 'b-doctor@example.com', roles: ['doctor'] },
    ]);
  });

  const http = () => request(app.getHttpServer());
  const as = (clinic: SeededClinic, email: string) =>
    bearer(clinic.members[email]!.userId, clinic.tenantId);
  const asDoctor = () => as(a, 'a-doctor@example.com');
  const asNurse = () => as(a, 'a-nurse@example.com');
  const member = (email: string, clinic: Clinic = a) =>
    clinic.members[email]!.membershipId;

  const send = (
    method: 'get' | 'post',
    path: string,
    body: object | undefined,
    token: string,
  ) => {
    const pending = http()[method](`${API}${path}`).set('Authorization', token);
    return body === undefined ? pending : pending.send(body);
  };
  const summaryPath = (patientId = a.patientId) =>
    `/patients/${patientId}/clinical-summary`;
  const getSummary = async (
    { patientId = a.patientId, token = asDoctor(), query = '' } = {} as {
      patientId?: string;
      token?: string;
      query?: string;
    },
  ) =>
    (await send('get', `${summaryPath(patientId)}${query}`, undefined, token)
      .expect(200)
      .then((res) => res.body.data)) as SummaryBody;
  const create = (
    section: 'allergies' | 'conditions' | 'medications' | 'history-entries',
    body: object,
    { patientId = a.patientId, token = asDoctor() } = {},
  ) => send('post', `/patients/${patientId}/${section}`, body, token);
  const created = async (
    section: 'allergies' | 'conditions' | 'medications' | 'history-entries',
    body: object,
    options: { patientId?: string; token?: string } = {},
  ) =>
    (await create(section, body, options).expect(201)).body.data as EntryBody;
  const change = (
    path: string,
    body: object,
    { patientId = a.patientId, token = asDoctor() } = {},
  ) => send('post', `/patients/${patientId}/${path}`, body, token);
  const confirmNoKnown = ({
    patientId = a.patientId,
    token = asDoctor(),
  } = {}) =>
    send('post', `/patients/${patientId}/allergies/no-known`, {}, token);
  const expectError = (res: request.Response, status: number, code: string) => {
    expect({ status: res.status, code: res.body.error?.code }).toEqual({
      status,
      code,
    });
  };
  const auditRows = (action: string) =>
    owner.auditLog.findMany({
      where: { action },
      select: {
        tenantId: true,
        entityType: true,
        entityId: true,
        changedFields: true,
        actorMembershipId: true,
      },
      orderBy: { occurredAt: 'asc' },
    });
  const archive = (patientId: string) =>
    owner.patient.update({
      where: { id: patientId },
      data: { archivedAt: new Date(NOW), archiveReason: 'Moved away' },
    });

  describe('an untouched patient', () => {
    it('is not_assessed with four empty lists, and the read is no-store', async () => {
      const res = await send(
        'get',
        summaryPath(),
        undefined,
        asDoctor(),
      ).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.body.data).toEqual({
        patientId: a.patientId,
        allergyState: 'not_assessed',
        noKnownAllergiesAt: null,
        allergies: [],
        conditions: [],
        medications: [],
        history: [],
      });
    });
  });

  describe('creating entries', () => {
    it('records each kind with its fields, author, version 1 and its status', async () => {
      const allergy = await created('allergies', PENICILLIN);
      expect(allergy).toEqual({
        id: expect.any(String),
        substance: 'Penicillin',
        category: 'medication',
        reaction: 'Hives',
        severity: 'severe',
        onset: '2015',
        notes: null,
        status: 'active',
        statusReason: null,
        version: 1,
        recordedBy: {
          membershipId: member('a-doctor@example.com'),
          fullName: 'a-doctor@example.com',
        },
        createdAt: NOW,
        updatedAt: NOW,
      });

      const condition = await created('conditions', DIABETES);
      expect(condition).toMatchObject({
        description: 'Type 2 diabetes mellitus',
        icd10Code: 'E11.9',
        onset: '2018-03',
        resolvedOn: null,
        status: 'active',
        version: 1,
      });

      const medication = await created('medications', METFORMIN);
      expect(medication).toMatchObject({
        genericName: 'Metformin',
        brandName: 'Glucophage',
        strength: '500 mg',
        instructions: 'One tablet twice a day with meals',
        startedOn: '2018-04',
        stoppedOn: null,
        status: 'current',
      });

      const entry = await created('history-entries', {
        ...APPENDECTOMY,
        notes: '  Uneventful  ',
      });
      expect(entry).toMatchObject({
        category: 'surgery',
        description: 'Appendectomy',
        relative: null,
        occurredOn: '2009-07-14',
        notes: 'Uneventful',
        status: 'recorded',
      });

      const summary = await getSummary();
      expect(summary.allergyState).toBe('has_allergies');
      expect(summary.allergies).toEqual([allergy]);
      expect(summary.conditions).toEqual([condition]);
      expect(summary.medications).toEqual([medication]);
      expect(summary.history).toEqual([entry]);
    });

    it('a family history entry may name the relative; other categories may not', async () => {
      await created('history-entries', {
        category: 'family',
        description: 'Hypertension',
        relative: 'Mother',
      });
      const res = await create('history-entries', {
        ...APPENDECTOMY,
        relative: 'Mother',
      }).expect(400);
      expect(res.body.error.details).toEqual([
        expect.objectContaining({ field: 'relative', code: 'INVALID_VALUE' }),
      ]);
    });

    it.each([
      [
        'allergies',
        { ...PENICILLIN, substance: '   ' },
        'substance',
        'REQUIRED',
      ],
      [
        'allergies',
        { ...PENICILLIN, substance: 'x'.repeat(201) },
        'substance',
        'TOO_LONG',
      ],
      [
        'allergies',
        { ...PENICILLIN, category: 'drug' },
        'category',
        'INVALID_VALUE',
      ],
      [
        'allergies',
        { ...PENICILLIN, severity: 'fatal' },
        'severity',
        'INVALID_VALUE',
      ],
      [
        'allergies',
        { ...PENICILLIN, onset: '2015-13' },
        'onset',
        'INVALID_VALUE',
      ],
      ['allergies', { ...PENICILLIN, onset: '1899' }, 'onset', 'OUT_OF_RANGE'],
      ['allergies', { ...PENICILLIN, onset: '2027' }, 'onset', 'OUT_OF_RANGE'],
      [
        'allergies',
        { ...PENICILLIN, onset: '15/05/2015' },
        'onset',
        'INVALID_FORMAT',
      ],
      [
        'allergies',
        { ...PENICILLIN, status: 'inactive' },
        'status',
        'UNKNOWN_FIELD',
      ],
      [
        'allergies',
        { ...PENICILLIN, tenantId: MISSING },
        'tenantId',
        'UNKNOWN_FIELD',
      ],
      [
        'allergies',
        { ...PENICILLIN, patientId: MISSING },
        'patientId',
        'UNKNOWN_FIELD',
      ],
      ['allergies', { ...PENICILLIN, version: 3 }, 'version', 'UNKNOWN_FIELD'],
      [
        'allergies',
        { ...PENICILLIN, createdByMembershipId: MISSING },
        'createdByMembershipId',
        'UNKNOWN_FIELD',
      ],
      ['conditions', { description: '' }, 'description', 'REQUIRED'],
      [
        'conditions',
        { ...DIABETES, icd10Code: 'diabetes' },
        'icd10Code',
        'INVALID_FORMAT',
      ],
      ['medications', { genericName: '' }, 'genericName', 'REQUIRED'],
      [
        'medications',
        { ...METFORMIN, startedOn: '2018-02-30' },
        'startedOn',
        'INVALID_VALUE',
      ],
      [
        'history-entries',
        { ...APPENDECTOMY, category: 'vaccination' },
        'category',
        'INVALID_VALUE',
      ],
      ['history-entries', { category: 'social' }, 'description', 'REQUIRED'],
    ] as const)(
      '%s: %j is 400 on %s (%s)',
      async (section, body, field, code) => {
        const res = await create(section, body).expect(400);
        expect(res.body.error.code).toBe('VALIDATION_FAILED');
        expect(res.body.error.details).toContainEqual(
          expect.objectContaining({ field, code }),
        );
      },
    );

    it('an unknown patient, or another clinic’s, is 404 and nothing is created', async () => {
      expectError(
        await create('allergies', PENICILLIN, { patientId: MISSING }),
        404,
        'NOT_FOUND',
      );
      expectError(
        await create('allergies', PENICILLIN, { patientId: b.patientId }),
        404,
        'NOT_FOUND',
      );
      expect(await owner.patientAllergy.count()).toBe(0);
    });

    it('the same Idempotency-Key twice creates one entry', async () => {
      const key = 'b2f1d2c4-6a8e-4d4b-9f0e-1a2b3c4d5e6f';
      const first = await create('medications', METFORMIN)
        .set('Idempotency-Key', key)
        .expect(201);
      const second = await create('medications', METFORMIN)
        .set('Idempotency-Key', key)
        .expect(201);
      expect(second.body).toEqual(first.body);
      expect(await owner.patientMedication.count()).toBe(1);
    });
  });

  describe('ordering in the summary', () => {
    it('active first, then by severity (allergies) and newest first', async () => {
      const mild = await created('allergies', {
        substance: 'Dust mites',
        category: 'environment',
        severity: 'mild',
      });
      clock.advance(60_000);
      const severe = await created('allergies', PENICILLIN);
      clock.advance(60_000);
      const unknown = await created('allergies', {
        substance: 'Shrimp',
        category: 'food',
      });
      expect(unknown.severity).toBe('unknown');
      clock.advance(60_000);
      await change(`allergies/${severe.id}/inactivate`, {
        reason: 'Tolerated amoxicillin in 2024',
        version: 1,
      }).expect(200);

      const summary = await getSummary();
      expect(summary.allergies.map((allergy) => allergy.substance)).toEqual([
        'Dust mites',
        'Shrimp',
        'Penicillin',
      ]);
      expect(mild.severity).toBe('mild');

      const oldCondition = await created('conditions', {
        description: 'Pneumonia',
      });
      clock.advance(60_000);
      await created('conditions', { description: 'Hypertension' });
      await change(`conditions/${oldCondition.id}/resolve`, {
        resolvedOn: '2020',
        version: 1,
      }).expect(200);
      expect(
        (await getSummary()).conditions.map((condition) => condition.status),
      ).toEqual(['active', 'resolved']);

      await created('history-entries', {
        category: 'social',
        description: 'Non-smoker',
      });
      await created('history-entries', {
        category: 'family',
        description: 'Diabetes',
        relative: 'Father',
      });
      await created('history-entries', APPENDECTOMY);
      expect(
        (await getSummary()).history.map((entry) => entry.category),
      ).toEqual(['surgery', 'family', 'social']);
    });
  });

  describe('allergy state', () => {
    it('confirm none -> add one (confirmation cleared) -> take it off (not_assessed)', async () => {
      const confirmed = await confirmNoKnown().expect(200);
      expect(confirmed.body.data).toEqual({
        patientId: a.patientId,
        allergyState: 'no_known_allergies',
        noKnownAllergiesAt: NOW,
      });
      expect((await getSummary()).allergyState).toBe('no_known_allergies');

      const allergy = await created('allergies', PENICILLIN, {
        token: asNurse(),
      });
      let summary = await getSummary();
      expect(summary.allergyState).toBe('has_allergies');
      expect(summary.noKnownAllergiesAt).toBeNull();

      await change(`allergies/${allergy.id}/inactivate`, {
        reason: 'Allergy test negative',
        version: 1,
      }).expect(200);
      summary = await getSummary();
      expect(summary.allergyState).toBe('not_assessed');
    });

    it('"no known allergies" with an active allergy is 409 CONFLICT and changes nothing', async () => {
      await created('allergies', PENICILLIN);
      expectError(await confirmNoKnown(), 409, 'CONFLICT');
      const summary = await getSummary();
      expect(summary.allergyState).toBe('has_allergies');
      expect(summary.noKnownAllergiesAt).toBeNull();
    });

    it('a nurse may confirm; confirming twice keeps one state', async () => {
      await confirmNoKnown({ token: asNurse() }).expect(200);
      clock.advance(60_000);
      const again = await confirmNoKnown().expect(200);
      expect(again.body.data.noKnownAllergiesAt).toBe(
        new Date(Date.parse(NOW) + 60_000).toISOString(),
      );
    });

    it('a confirmation and a new allergy in parallel never leave both', async () => {
      for (let attempt = 0; attempt < 10; attempt++) {
        await resetTenancyData(owner);
        a = await seedSummaryClinic('clinic-a', [
          { email: 'a-doctor@example.com', roles: ['doctor'] },
        ]);
        await Promise.all([confirmNoKnown(), create('allergies', PENICILLIN)]);
        const summary = await getSummary();
        const hasActiveAllergy = summary.allergies.some(
          (allergy) => allergy.status === 'active',
        );
        expect(hasActiveAllergy && summary.noKnownAllergiesAt !== null).toBe(
          false,
        );
      }
    });
  });

  describe('lifecycle changes', () => {
    it('inactivate, resolve and stop set the status, the reason or date, and move the version', async () => {
      const allergy = await created('allergies', PENICILLIN);
      const inactivated = (
        await change(`allergies/${allergy.id}/inactivate`, {
          reason: '  Tolerated a test dose  ',
          version: 1,
        }).expect(200)
      ).body.data as EntryBody;
      expect(inactivated).toMatchObject({
        status: 'inactive',
        statusReason: 'Tolerated a test dose',
        version: 2,
        substance: 'Penicillin',
      });

      const condition = await created('conditions', DIABETES, {
        token: asDoctor(),
      });
      const resolved = (
        await change(`conditions/${condition.id}/resolve`, {
          resolvedOn: '2025-06',
          version: 1,
        }).expect(200)
      ).body.data as EntryBody;
      expect(resolved).toMatchObject({
        status: 'resolved',
        resolvedOn: '2025-06',
        statusReason: null,
        version: 2,
      });

      const medication = await created('medications', METFORMIN);
      const stopped = (
        await change(`medications/${medication.id}/stop`, {
          version: 1,
        }).expect(200)
      ).body.data as EntryBody;
      expect(stopped).toMatchObject({
        status: 'stopped',
        stoppedOn: null,
        version: 2,
      });
    });

    it('a stop or resolve date before the start is 400; the same year is not', async () => {
      const condition = await created('conditions', DIABETES);
      const res = await change(`conditions/${condition.id}/resolve`, {
        resolvedOn: '2017',
        version: 1,
      }).expect(400);
      expect(res.body.error.details).toEqual([
        expect.objectContaining({ field: 'resolvedOn', code: 'OUT_OF_RANGE' }),
      ]);
      await change(`conditions/${condition.id}/resolve`, {
        resolvedOn: '2018',
        version: 1,
      }).expect(200);

      const medication = await created('medications', METFORMIN);
      const stop = await change(`medications/${medication.id}/stop`, {
        stoppedOn: '2018-03-31',
        version: 1,
      }).expect(400);
      expect(stop.body.error.details).toEqual([
        expect.objectContaining({ field: 'stoppedOn', code: 'OUT_OF_RANGE' }),
      ]);
    });

    it('entered in error: hidden by default, shown with the flag, and nothing more can be done with it', async () => {
      const entries = {
        allergies: await created('allergies', PENICILLIN),
        conditions: await created('conditions', DIABETES),
        medications: await created('medications', METFORMIN),
        'history-entries': await created('history-entries', APPENDECTOMY),
      };
      for (const [section, entry] of Object.entries(entries)) {
        const marked = (
          await change(`${section}/${entry.id}/entered-in-error`, {
            reason: 'Wrong patient',
            version: 1,
          }).expect(200)
        ).body.data as EntryBody;
        expect(marked).toMatchObject({
          status: 'entered_in_error',
          statusReason: 'Wrong patient',
          version: 2,
        });
        expectError(
          await change(`${section}/${entry.id}/entered-in-error`, {
            reason: 'Again',
            version: 2,
          }),
          409,
          'CONFLICT',
        );
      }
      expectError(
        await change(`allergies/${entries.allergies.id}/inactivate`, {
          reason: 'x',
          version: 2,
        }),
        409,
        'CONFLICT',
      );

      const summary = await getSummary();
      expect(summary).toMatchObject({
        allergies: [],
        conditions: [],
        medications: [],
        history: [],
        allergyState: 'not_assessed',
      });
      const withErrors = await getSummary({
        query: '?includeEnteredInError=true',
      });
      expect(withErrors.allergies).toHaveLength(1);
      expect(withErrors.conditions).toHaveLength(1);
      expect(withErrors.medications).toHaveLength(1);
      expect(withErrors.history).toHaveLength(1);
    });

    it('resolving a resolved condition or stopping a stopped medication is 409 CONFLICT', async () => {
      const condition = await created('conditions', DIABETES);
      await change(`conditions/${condition.id}/resolve`, { version: 1 }).expect(
        200,
      );
      expectError(
        await change(`conditions/${condition.id}/resolve`, { version: 2 }),
        409,
        'CONFLICT',
      );
      const medication = await created('medications', METFORMIN);
      await change(`medications/${medication.id}/stop`, { version: 1 }).expect(
        200,
      );
      expectError(
        await change(`medications/${medication.id}/stop`, { version: 2 }),
        409,
        'CONFLICT',
      );
    });

    it('a stale version is 409 VERSION_CONFLICT; a missing reason is 400', async () => {
      const allergy = await created('allergies', PENICILLIN);
      expectError(
        await change(`allergies/${allergy.id}/inactivate`, {
          reason: 'Tolerated',
          version: 2,
        }),
        409,
        'VERSION_CONFLICT',
      );
      const res = await change(`allergies/${allergy.id}/entered-in-error`, {
        reason: ' ',
        version: 1,
      }).expect(400);
      expect(res.body.error.details).toContainEqual(
        expect.objectContaining({ field: 'reason', code: 'REQUIRED' }),
      );
    });

    it('an entry of another patient, an unknown entry, or another clinic’s is 404 and unchanged', async () => {
      const otherPatientsAllergy = await created('allergies', PENICILLIN, {
        patientId: a.otherPatientId,
      });
      const clinicBAllergy = await created('allergies', PENICILLIN, {
        patientId: b.patientId,
        token: as(b, 'b-doctor@example.com'),
      });
      for (const entryId of [otherPatientsAllergy.id, MISSING]) {
        expectError(
          await change(`allergies/${entryId}/inactivate`, {
            reason: 'x',
            version: 1,
          }),
          404,
          'NOT_FOUND',
        );
      }
      expectError(
        await change(
          `allergies/${clinicBAllergy.id}/inactivate`,
          { reason: 'x', version: 1 },
          { patientId: b.patientId },
        ),
        404,
        'NOT_FOUND',
      );
      expect(
        (await owner.patientAllergy.findMany()).map((row) => row.status),
      ).toEqual(['active', 'active']);
    });
  });

  describe('duplicates and limits', () => {
    it('a second active allergy to the same substance (any case) is 409 CONFLICT_UNIQUE; allowed again once the first is off the list', async () => {
      const first = await created('allergies', PENICILLIN);
      expectError(
        await create('allergies', { ...PENICILLIN, substance: 'PENICILLIN' }),
        409,
        'CONFLICT_UNIQUE',
      );
      await change(`allergies/${first.id}/inactivate`, {
        reason: 'Resolved',
        version: 1,
      }).expect(200);
      await created('allergies', PENICILLIN);
    });

    it('a second active condition with the same description is 409, also when sent in parallel', async () => {
      const results = await Promise.all([
        create('conditions', DIABETES),
        create('conditions', {
          ...DIABETES,
          description: 'type 2 DIABETES mellitus',
        }),
      ]);
      expect(
        results
          .map((res) => res.status)
          .sort((first, second) => first - second),
      ).toEqual([201, 409]);
      const condition = (await getSummary()).conditions[0]!;
      await change(`conditions/${condition.id}/entered-in-error`, {
        reason: 'Duplicate',
        version: 1,
      }).expect(200);
      await created('conditions', DIABETES);
    });

    it('the 201st entry of a section is 409 CONFLICT', async () => {
      await owner.patientHistoryEntry.createMany({
        data: Array.from({ length: 200 }, (_, index) => ({
          tenantId: a.tenantId,
          patientId: a.patientId,
          category: 'other' as const,
          description: `Entry ${index}`,
          createdByMembershipId: member('a-doctor@example.com'),
          updatedByMembershipId: member('a-doctor@example.com'),
        })),
      });
      expectError(
        await create('history-entries', APPENDECTOMY),
        409,
        'CONFLICT',
      );
      await created('history-entries', APPENDECTOMY, {
        patientId: a.otherPatientId,
      });
    });
  });

  describe('an archived patient', () => {
    it('the summary stays readable; every write is 409 PATIENT_ARCHIVED', async () => {
      const allergy = await created('allergies', PENICILLIN);
      await archive(a.patientId);
      expect((await getSummary()).allergies).toHaveLength(1);
      for (const res of [
        await create('allergies', { ...PENICILLIN, substance: 'Sulfa' }),
        await create('conditions', DIABETES),
        await create('medications', METFORMIN),
        await create('history-entries', APPENDECTOMY),
        await confirmNoKnown(),
        await change(`allergies/${allergy.id}/inactivate`, {
          reason: 'x',
          version: 1,
        }),
        await change(`allergies/${allergy.id}/entered-in-error`, {
          reason: 'x',
          version: 1,
        }),
      ]) {
        expectError(res, 409, 'PATIENT_ARCHIVED');
        expect(res.body.error.message).toBe(
          'This patient record is archived. Restore it before changing it.',
        );
      }
    });
  });

  describe('roles', () => {
    it('a nurse records allergies, medications and history, and reads the summary', async () => {
      const token = asNurse();
      await created('allergies', PENICILLIN, { token });
      await created('medications', METFORMIN, { token });
      await created('history-entries', APPENDECTOMY, { token });
      await getSummary({ token });
    });

    it('a nurse cannot record a condition or take anything off a list (403)', async () => {
      const token = asNurse();
      const allergy = await created('allergies', PENICILLIN);
      const medication = await created('medications', METFORMIN);
      const entry = await created('history-entries', APPENDECTOMY);
      for (const res of [
        await create('conditions', DIABETES, { token }),
        await change(
          `allergies/${allergy.id}/inactivate`,
          { reason: 'x', version: 1 },
          { token },
        ),
        await change(
          `allergies/${allergy.id}/entered-in-error`,
          { reason: 'x', version: 1 },
          { token },
        ),
        await change(
          `medications/${medication.id}/stop`,
          { version: 1 },
          {
            token,
          },
        ),
        await change(
          `history-entries/${entry.id}/entered-in-error`,
          { reason: 'x', version: 1 },
          { token },
        ),
      ]) {
        expectError(res, 403, 'FORBIDDEN');
      }
    });

    it.each([
      'a-recep@example.com',
      'a-owner@example.com',
      'a-admin@example.com',
    ])('%s gets 403 everywhere, with no read logged', async (email) => {
      const token = as(a, email);
      await created('allergies', PENICILLIN);
      expectError(
        await send('get', summaryPath(), undefined, token),
        403,
        'FORBIDDEN',
      );
      expectError(
        await create('allergies', PENICILLIN, { token }),
        403,
        'FORBIDDEN',
      );
      expectError(await confirmNoKnown({ token }), 403, 'FORBIDDEN');
      expect(await auditRows('patient.clinical_summary_viewed')).toEqual([]);
    });
  });

  describe('isolation', () => {
    it('another clinic’s patient is 404 for the summary; Clinic B’s entries are never shown', async () => {
      await created('allergies', PENICILLIN, {
        patientId: b.patientId,
        token: as(b, 'b-doctor@example.com'),
      });
      expectError(
        await send('get', summaryPath(b.patientId), undefined, asDoctor()),
        404,
        'NOT_FOUND',
      );
      expect((await getSummary()).allergies).toEqual([]);
      expect(
        (
          await getSummary({
            patientId: b.patientId,
            token: as(b, 'b-doctor@example.com'),
          })
        ).allergies,
      ).toHaveLength(1);
    });
  });

  describe('audit and read logging', () => {
    it('one row per write with field names only, and one per read', async () => {
      const allergy = await created('allergies', PENICILLIN);
      await change(`allergies/${allergy.id}/inactivate`, {
        reason: 'Tolerated',
        version: 1,
      }).expect(200);
      await confirmNoKnown().expect(200);
      const condition = await created('conditions', DIABETES);
      await change(`conditions/${condition.id}/resolve`, {
        version: 1,
      }).expect(200);
      const medication = await created('medications', METFORMIN);
      await change(`medications/${medication.id}/entered-in-error`, {
        reason: 'Wrong patient',
        version: 1,
      }).expect(200);
      await created('history-entries', APPENDECTOMY);
      await getSummary();

      const doctor = member('a-doctor@example.com');
      expect(await auditRows('patient_allergy.recorded')).toEqual([
        {
          tenantId: a.tenantId,
          entityType: 'patient_allergy',
          entityId: allergy.id,
          changedFields: [
            'category',
            'onset',
            'reaction',
            'severity',
            'substance',
          ],
          actorMembershipId: doctor,
        },
      ]);
      expect(await auditRows('patient_allergy.inactivated')).toEqual([
        expect.objectContaining({
          entityId: allergy.id,
          changedFields: ['status', 'statusReason'],
        }),
      ]);
      expect(await auditRows('patient_allergy.no_known_confirmed')).toEqual([
        expect.objectContaining({
          entityType: 'patient',
          entityId: a.patientId,
          changedFields: ['noKnownAllergiesAt'],
        }),
      ]);
      expect(await auditRows('patient_condition.recorded')).toEqual([
        expect.objectContaining({
          entityType: 'patient_condition',
          changedFields: ['description', 'icd10Code', 'onset'],
        }),
      ]);
      expect(await auditRows('patient_condition.resolved')).toEqual([
        expect.objectContaining({ changedFields: ['status'] }),
      ]);
      expect(await auditRows('patient_medication.recorded')).toHaveLength(1);
      expect(await auditRows('patient_medication.marked_in_error')).toEqual([
        expect.objectContaining({
          entityType: 'patient_medication',
          entityId: medication.id,
          changedFields: ['status', 'statusReason'],
        }),
      ]);
      expect(await auditRows('patient_history_entry.recorded')).toHaveLength(1);
      expect(await auditRows('patient.clinical_summary_viewed')).toEqual([
        {
          tenantId: a.tenantId,
          entityType: 'patient',
          entityId: a.patientId,
          changedFields: [],
          actorMembershipId: doctor,
        },
      ]);

      const everyAuditRow = JSON.stringify(await owner.auditLog.findMany());
      for (const clinicalText of [
        'Penicillin',
        'Hives',
        'diabetes',
        'Metformin',
        'Appendectomy',
        'Tolerated',
        'Wrong patient',
      ]) {
        expect(everyAuditRow).not.toContain(clinicalText);
      }
    });

    it('a summary that cannot be logged fails and returns nothing', async () => {
      await created('allergies', {
        ...PENICILLIN,
        substance: 'SUMMARY-MARKER',
      });
      await owner.$executeRawUnsafe(
        `REVOKE INSERT ON audit_logs FROM doctayo_app`,
      );
      try {
        const res = await send('get', summaryPath(), undefined, asDoctor());
        expectError(res, 500, 'INTERNAL_ERROR');
        expect(res.body.data).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toMatch(/MARKER/);
      } finally {
        await owner.$executeRawUnsafe(
          `GRANT INSERT ON audit_logs TO doctayo_app`,
        );
      }
    });
  });

  describe('log hygiene', () => {
    it('no substance, condition, drug or reason appears in the logs, also on a 400 or 409', async () => {
      const capture = captureOutput();
      try {
        const allergy = await created('allergies', {
          ...PENICILLIN,
          substance: 'SubstanceMarker',
        });
        await create('allergies', {
          ...PENICILLIN,
          substance: 'SubstanceMarker',
        }).expect(409);
        await create('conditions', {
          description: 'ConditionMarker',
          onset: 'bad-date',
        }).expect(400);
        await created('medications', { genericName: 'DrugMarker' });
        await change(`allergies/${allergy.id}/inactivate`, {
          reason: 'ReasonMarker',
          version: 1,
        }).expect(200);
        await getSummary();
      } finally {
        capture.restore();
      }
      expect(capture.text()).not.toMatch(
        /SubstanceMarker|ConditionMarker|DrugMarker|ReasonMarker/,
      );
    });
  });
});
