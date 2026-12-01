import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { captureOutput } from './setup/capture-output.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import type { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { bearer } from './support/test-authenticator.js';
import { HOUR, MINUTE, TestClock } from './support/test-clock.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';
/** Monday 7 December 2026, 09:00 in Manila. */
const NOW = '2026-12-07T01:00:00.000Z';

const ENCOUNTER_KEYS = [
  'amendments',
  'appointmentId',
  'assessment',
  'branchId',
  'chiefComplaint',
  'createdAt',
  'diagnoses',
  'finalizedAt',
  'finalizedBy',
  'id',
  'objective',
  'patient',
  'plan',
  'practitioner',
  'prescription',
  'startedAt',
  'status',
  'subjective',
  'updatedAt',
  'version',
  'vitalSigns',
  'voidReason',
  'voidedAt',
];
const SUMMARY_KEYS = [
  'appointmentId',
  'id',
  'patient',
  'practitioner',
  'startedAt',
  'status',
];

interface Clinic extends SeededClinic {
  patientId: string;
  secondPatientId: string;
  secondBranchId: string;
  inactiveBranchId: string;
}

interface EncounterBody {
  id: string;
  version: number;
  status: string;
  appointmentId: string | null;
  vitalSigns: { id: string; bmi: number | null }[];
  diagnoses: { id: string; isPrimary: boolean; icd10Code: string | null }[];
  amendments: { id: string }[];
}

/** Encounters, sub-phase 5.4 (plans/04-encounters.md §12), real PostgreSQL. */
describe('encounters (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  const clock = new TestClock(new Date(NOW));
  let a: Clinic;
  let b: Clinic;
  let sharedUserId: string;
  /** Each fixture appointment gets its own half hour, so they never overlap. */
  let nextAppointmentSlot = 0;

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

  async function addPatient(
    clinic: SeededClinic,
    number: number,
    names: { firstName: string; lastName: string },
  ) {
    const { membershipId } = Object.values(clinic.members)[0]!;
    return (
      await owner.patient.create({
        data: {
          ...names,
          tenantId: clinic.tenantId,
          patientNumber: `P-${String(number).padStart(6, '0')}`,
          sex: 'female',
          birthDate: new Date('1990-05-17T00:00:00Z'),
          phone: '+639171234567',
          createdByMembershipId: membershipId,
          updatedByMembershipId: membershipId,
        },
      })
    ).id;
  }

  async function seedEncounterClinic(
    slug: string,
    members: Parameters<typeof seedClinic>[2],
    practitioners: { email: string; isActive?: boolean }[],
  ): Promise<Clinic> {
    const clinic = await seedClinic(owner, slug, members);
    for (const { email, isActive = true } of practitioners) {
      await owner.practitionerProfile.create({
        data: {
          tenantId: clinic.tenantId,
          membershipId: clinic.members[email]!.membershipId,
          displayName: `Dr. ${email}`,
          isActive,
        },
      });
    }
    const patientId = await addPatient(clinic, 1, {
      firstName: 'Juana',
      lastName: 'PatientMarker',
    });
    const secondPatientId = await addPatient(clinic, 2, {
      firstName: 'Pedro',
      lastName: 'Other',
    });
    const secondBranchId = (
      await owner.branch.create({
        data: { tenantId: clinic.tenantId, name: 'Annex' },
      })
    ).id;
    const inactiveBranchId = (
      await owner.branch.create({
        data: { tenantId: clinic.tenantId, name: 'Closed', isActive: false },
      })
    ).id;
    return {
      ...clinic,
      patientId,
      secondPatientId,
      secondBranchId,
      inactiveBranchId,
    };
  }

  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    clock.setTime(NOW);
    nextAppointmentSlot = 0;
    await resetTenancyData(owner);
    sharedUserId = (
      await owner.user.create({
        data: { email: 'm@example.com', fullName: 'M', status: 'active' },
      })
    ).id;
    a = await seedEncounterClinic(
      'clinic-a',
      [
        { email: 'a-owner@example.com', roles: ['owner'] },
        { email: 'a-admin@example.com', roles: ['clinic_admin'] },
        { email: 'a-doctor@example.com', roles: ['doctor'] },
        { email: 'a-doctor2@example.com', roles: ['doctor'] },
        { email: 'a-doctor-owner@example.com', roles: ['owner', 'doctor'] },
        { email: 'a-nurse@example.com', roles: ['nurse'] },
        { email: 'a-recep@example.com', roles: ['receptionist'] },
        {
          email: 'a-gone@example.com',
          roles: ['doctor'],
          membershipStatus: 'suspended',
        },
        { email: 'a-inactive@example.com', roles: ['doctor'] },
        { email: 'm@example.com', roles: ['doctor'], userId: sharedUserId },
      ],
      [
        { email: 'a-doctor@example.com' },
        { email: 'a-doctor2@example.com' },
        { email: 'a-doctor-owner@example.com' },
        { email: 'a-gone@example.com' },
        { email: 'a-inactive@example.com', isActive: false },
        { email: 'm@example.com' },
      ],
    );
    b = await seedEncounterClinic(
      'clinic-b',
      [
        { email: 'b-owner@example.com', roles: ['owner'] },
        { email: 'b-doctor@example.com', roles: ['doctor'] },
        { email: 'm@example.com', roles: ['doctor'], userId: sharedUserId },
      ],
      [{ email: 'b-doctor@example.com' }, { email: 'm@example.com' }],
    );
  });

  const http = () => request(app.getHttpServer());
  const as = (clinic: SeededClinic, email: string) =>
    bearer(clinic.members[email]!.userId, clinic.tenantId);
  const asDoctor = () => as(a, 'a-doctor@example.com');
  const asDoctor2 = () => as(a, 'a-doctor2@example.com');
  const asNurse = () => as(a, 'a-nurse@example.com');
  const asDoctorB = () => as(b, 'b-doctor@example.com');
  const member = (email: string, clinic: Clinic = a) =>
    clinic.members[email]!.membershipId;
  const doctor = (clinic: Clinic = a) =>
    member(
      clinic === a ? 'a-doctor@example.com' : 'b-doctor@example.com',
      clinic,
    );

  const send = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    body: object | undefined,
    token: string,
  ) => {
    const pending = http()[method](`${API}${path}`).set('Authorization', token);
    return body === undefined ? pending : pending.send(body);
  };
  const start = (body: object, token = asNurse()) =>
    send('post', '/encounters', body, token);
  const startBody = (
    extra: Record<string, unknown> = {},
    clinic: Clinic = a,
  ) => ({
    patientId: clinic.patientId,
    branchId: clinic.branchId,
    practitionerMembershipId: doctor(clinic),
    ...extra,
  });
  const started = async (
    extra: Record<string, unknown> = {},
    token = asNurse(),
    clinic: Clinic = a,
  ): Promise<EncounterBody> =>
    (await start(startBody(extra, clinic), token).expect(201)).body.data;
  const save = (id: string, body: object, token = asDoctor()) =>
    send('patch', `/encounters/${id}`, body, token);
  const addVitals = (id: string, body: object, token = asNurse()) =>
    send('post', `/encounters/${id}/vital-signs`, body, token);
  const removeVitals = (id: string, vitalSignsId: string, token = asNurse()) =>
    send(
      'delete',
      `/encounters/${id}/vital-signs/${vitalSignsId}`,
      undefined,
      token,
    );
  const addDiagnosis = (id: string, body: object, token = asDoctor()) =>
    send('post', `/encounters/${id}/diagnoses`, body, token);
  const changeDiagnosis = (
    id: string,
    diagnosisId: string,
    body: object,
    token = asDoctor(),
  ) => send('patch', `/encounters/${id}/diagnoses/${diagnosisId}`, body, token);
  const removeDiagnosis = (
    id: string,
    diagnosisId: string,
    token = asDoctor(),
  ) =>
    send(
      'delete',
      `/encounters/${id}/diagnoses/${diagnosisId}`,
      undefined,
      token,
    );
  const sign = (id: string, version: number, token = asDoctor()) =>
    send('post', `/encounters/${id}/sign`, { version }, token);
  const amend = (id: string, body: object, token = asDoctor()) =>
    send('post', `/encounters/${id}/amendments`, body, token);
  const voidEncounter = (id: string, body: object, token = asDoctor()) =>
    send('post', `/encounters/${id}/void`, body, token);
  const getEncounter = (id: string, token = asDoctor()) =>
    send('get', `/encounters/${id}`, undefined, token);
  const history = (patientId: string, query: object = {}, token = asDoctor()) =>
    http()
      .get(`${API}/patients/${patientId}/encounters`)
      .query(query)
      .set('Authorization', token);
  const listEncounters = (query: object, token = asDoctor()) =>
    http().get(`${API}/encounters`).query(query).set('Authorization', token);

  /** A doctor's note ready to sign. */
  const readyToSign = async (extra: Record<string, unknown> = {}) => {
    const encounter = await started(extra);
    return (
      await save(encounter.id, {
        version: encounter.version,
        assessment: 'Viral upper respiratory infection',
      }).expect(200)
    ).body.data as EncounterBody;
  };

  async function appointmentWith({
    status = 'checked_in',
    kind = 'scheduled',
    clinic = a,
    patientId = clinic.patientId,
    branchId = clinic.branchId,
  }: {
    status?: 'scheduled' | 'checked_in' | 'completed' | 'cancelled' | 'no_show';
    kind?: 'scheduled' | 'walk_in';
    clinic?: Clinic;
    patientId?: string;
    branchId?: string;
  } = {}) {
    const createdBy = member(
      clinic === a ? 'a-recep@example.com' : 'b-owner@example.com',
      clinic,
    );
    return owner.appointment.create({
      data: {
        tenantId: clinic.tenantId,
        branchId,
        patientId,
        practitionerMembershipId: doctor(clinic),
        kind,
        status,
        startsAt: new Date(Date.parse(NOW) + nextAppointmentSlot * 30 * MINUTE),
        endsAt: new Date(
          Date.parse(NOW) + (nextAppointmentSlot++ + 1) * 30 * MINUTE,
        ),
        checkedInAt: status === 'checked_in' ? new Date(NOW) : null,
        cancelledAt: status === 'cancelled' ? new Date(NOW) : null,
        cancelReason: status === 'cancelled' ? 'x' : null,
        createdByMembershipId: createdBy,
        updatedByMembershipId: createdBy,
      },
    });
  }

  const fieldCodes = (body: {
    error: { details?: { field: string; code: string }[] };
  }) => {
    const codes: Record<string, string[]> = {};
    for (const detail of body.error.details ?? [])
      (codes[detail.field] ??= []).push(detail.code);
    return codes;
  };
  const expectError = (
    res: { status: number; body: { error?: { code: string } } },
    status: number,
    code: string,
  ) => {
    expect({ status: res.status, code: res.body.error?.code }).toEqual({
      status,
      code,
    });
  };
  const encounterCount = () => owner.encounter.count();
  const auditRows = (action: string) =>
    owner.auditLog.findMany({
      where: { action },
      orderBy: { occurredAt: 'asc' },
    });
  const storedEncounter = (id: string) =>
    owner.encounter.findUniqueOrThrow({
      where: { id },
      include: { vitalSigns: true, diagnoses: true, amendments: true },
    });

  describe('starting', () => {
    it('starts a consultation from a checked-in appointment with only the documented fields', async () => {
      const appointment = await appointmentWith();
      const res = await start(
        startBody({ appointmentId: appointment.id }),
      ).expect(201);
      expect(Object.keys(res.body.data).sort()).toEqual(ENCOUNTER_KEYS);
      const profile = await owner.practitionerProfile.findFirstOrThrow({
        where: { membershipId: doctor() },
      });
      expect(res.body.data).toMatchObject({
        status: 'draft',
        branchId: a.branchId,
        appointmentId: appointment.id,
        chiefComplaint: null,
        subjective: null,
        objective: null,
        assessment: null,
        plan: null,
        vitalSigns: [],
        diagnoses: [],
        amendments: [],
        startedAt: NOW,
        finalizedAt: null,
        finalizedBy: null,
        voidedAt: null,
        voidReason: null,
        version: 1,
      });
      expect(res.body.data.patient).toEqual({
        id: a.patientId,
        patientNumber: 'P-000001',
        firstName: 'Juana',
        lastName: 'PatientMarker',
        sex: 'female',
        birthDate: '1990-05-17',
      });
      expect(res.body.data.practitioner).toEqual({
        membershipId: doctor(),
        profileId: profile.id,
        displayName: profile.displayName,
      });
    });

    it('starts from a walk-in and without any appointment', async () => {
      const walkIn = await appointmentWith({ kind: 'walk_in' });
      await start(startBody({ appointmentId: walkIn.id })).expect(201);
      const withoutAppointment = await started();
      expect(withoutAppointment.appointmentId).toBeNull();
      expect(await encounterCount()).toBe(2);
    });

    it.each(['scheduled', 'completed', 'cancelled', 'no_show'] as const)(
      'refuses a %s appointment',
      async (status) => {
        const appointment = await appointmentWith({ status });
        expectError(
          await start(startBody({ appointmentId: appointment.id })),
          409,
          'CONFLICT',
        );
      },
    );

    it('refuses another patient’s or another branch’s appointment', async () => {
      const otherPatients = await appointmentWith({
        patientId: a.secondPatientId,
      });
      const otherBranch = await appointmentWith({ branchId: a.secondBranchId });
      for (const appointment of [otherPatients, otherBranch]) {
        expectError(
          await start(startBody({ appointmentId: appointment.id })),
          409,
          'CONFLICT',
        );
      }
      expect(await encounterCount()).toBe(0);
    });

    it('allows one consultation per appointment, again once the first is voided', async () => {
      const appointment = await appointmentWith();
      const first = await started({ appointmentId: appointment.id });
      expectError(
        await start(startBody({ appointmentId: appointment.id })),
        409,
        'CONFLICT',
      );
      await voidEncounter(first.id, {
        version: 1,
        reason: 'Wrong patient',
      }).expect(200);
      await start(startBody({ appointmentId: appointment.id })).expect(201);
    });

    it('two parallel starts for one appointment give one consultation', async () => {
      const appointment = await appointmentWith();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          start(startBody({ appointmentId: appointment.id })),
        ),
      );
      expect(
        results
          .map((res) => res.status)
          .sort((first, second) => first - second),
      ).toEqual([201, 409, 409, 409, 409]);
      expect(await encounterCount()).toBe(1);
    });

    it('refuses an inactive branch on the field', async () => {
      const res = await start(
        startBody({ branchId: a.inactiveBranchId }),
      ).expect(400);
      expect(fieldCodes(res.body)).toEqual({ branchId: ['INVALID_VALUE'] });
    });

    it.each([
      ['a member without a profile', 'a-recep@example.com'],
      ['an inactive profile', 'a-inactive@example.com'],
      ['a suspended doctor', 'a-gone@example.com'],
    ])('refuses %s as practitioner', async (_label, email) => {
      expectError(
        await start(startBody({ practitionerMembershipId: member(email) })),
        422,
        'NOT_A_PRACTITIONER',
      );
    });

    it('refuses an archived patient', async () => {
      await owner.patient.update({
        where: { id: a.patientId },
        data: { archivedAt: new Date(NOW), archiveReason: 'Moved away' },
      });
      expectError(await start(startBody()), 409, 'PATIENT_ARCHIVED');
    });

    it('answers 404 for another clinic’s patient, branch, practitioner or appointment, and writes nothing', async () => {
      const foreignAppointment = await appointmentWith({ clinic: b });
      for (const foreign of [
        { patientId: b.patientId },
        { branchId: b.branchId },
        { practitionerMembershipId: doctor(b) },
        { appointmentId: foreignAppointment.id },
        { patientId: MISSING },
      ]) {
        expectError(await start(startBody(foreign)), 404, 'NOT_FOUND');
      }
      expect(await encounterCount()).toBe(0);
    });

    it('refuses fields a client may not set', async () => {
      for (const extra of [
        { status: 'finalized' },
        { tenantId: b.tenantId },
        { startedAt: NOW },
        { version: 3 },
        { chiefComplaint: 'Cough' },
      ]) {
        await start(startBody(extra)).expect(400);
      }
      expect(await encounterCount()).toBe(0);
    });
  });

  describe('draft saving', () => {
    it('saves the fields sent and moves the version on', async () => {
      const encounter = await started();
      const res = await save(encounter.id, {
        version: 1,
        chiefComplaint: 'Cough for three days',
        subjective: 'Productive cough',
        objective: 'Clear lungs',
        assessment: 'Acute bronchitis',
        plan: 'Fluids and rest',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        chiefComplaint: 'Cough for three days',
        subjective: 'Productive cough',
        objective: 'Clear lungs',
        assessment: 'Acute bronchitis',
        plan: 'Fluids and rest',
        version: 2,
      });
      const cleared = await save(encounter.id, {
        version: 2,
        plan: null,
      }).expect(200);
      expect(cleared.body.data).toMatchObject({ plan: null, version: 3 });
    });

    it('refuses a stale version and lets one of two parallel saves win', async () => {
      const encounter = await started();
      await save(encounter.id, { version: 1, subjective: 'first' }).expect(200);
      expectError(
        await save(encounter.id, { version: 1, subjective: 'stale' }),
        409,
        'VERSION_CONFLICT',
      );
      const results = await Promise.all([
        save(encounter.id, { version: 2, subjective: 'tab one' }),
        save(encounter.id, { version: 2, subjective: 'tab two' }),
      ]);
      expect(
        results
          .map((res) => res.status)
          .sort((first, second) => first - second),
      ).toEqual([200, 409]);
      expect((await storedEncounter(encounter.id)).version).toBe(3);
    });

    it('a save that changes nothing keeps the version and writes no audit row', async () => {
      const encounter = await started();
      await save(encounter.id, { version: 1, subjective: 'same' }).expect(200);
      const unchanged = await save(encounter.id, {
        version: 2,
        subjective: 'same',
      }).expect(200);
      expect(unchanged.body.data.version).toBe(2);
      expect(await auditRows('encounter.updated')).toHaveLength(1);
      expectError(
        await save(encounter.id, { version: 1, subjective: 'same' }),
        409,
        'VERSION_CONFLICT',
      );
    });

    it('validates lengths and refuses fields that cannot change', async () => {
      const encounter = await started();
      const tooLong = await save(encounter.id, {
        version: 1,
        subjective: 'x'.repeat(20_001),
        chiefComplaint: 'x'.repeat(1_001),
      }).expect(400);
      expect(fieldCodes(tooLong.body)).toEqual({
        subjective: ['TOO_LONG'],
        chiefComplaint: ['TOO_LONG'],
      });
      await save(encounter.id, { version: 1, plan: 'x'.repeat(20_000) }).expect(
        200,
      );
      for (const body of [
        { version: 2, patientId: a.secondPatientId },
        { version: 2, branchId: a.secondBranchId },
        { version: 2, status: 'finalized' },
        { version: 2, finalizedAt: NOW },
        { subjective: 'no version' },
      ]) {
        await save(encounter.id, body).expect(400);
      }
    });

    it('lets the nurse save the complaint but not the doctor’s notes or the practitioner', async () => {
      const encounter = await started();
      await save(
        encounter.id,
        { version: 1, chiefComplaint: 'Fever' },
        asNurse(),
      ).expect(200);
      for (const body of [
        { version: 2, assessment: 'Dengue?' },
        { version: 2, chiefComplaint: 'Fever', plan: 'x' },
        {
          version: 2,
          practitionerMembershipId: member('a-doctor2@example.com'),
        },
      ]) {
        expectError(
          await save(encounter.id, body, asNurse()),
          403,
          'FORBIDDEN',
        );
      }
      const stored = await storedEncounter(encounter.id);
      expect(stored).toMatchObject({
        assessment: null,
        plan: null,
        version: 2,
      });
    });

    it('lets a doctor hand the consultation to another practitioner', async () => {
      const encounter = await readyToSign();
      const handedOver = await save(encounter.id, {
        version: encounter.version,
        practitionerMembershipId: member('a-doctor2@example.com'),
      }).expect(200);
      expect(handedOver.body.data.practitioner.membershipId).toBe(
        member('a-doctor2@example.com'),
      );
      expectError(
        await sign(encounter.id, handedOver.body.data.version),
        403,
        'NOT_ENCOUNTER_PRACTITIONER',
      );
      await sign(
        encounter.id,
        handedOver.body.data.version,
        asDoctor2(),
      ).expect(200);
    });

    it('refuses a practitioner who cannot be one, or another clinic’s', async () => {
      const encounter = await started();
      expectError(
        await save(encounter.id, {
          version: 1,
          practitionerMembershipId: member('a-recep@example.com'),
        }),
        422,
        'NOT_A_PRACTITIONER',
      );
      expectError(
        await save(encounter.id, {
          version: 1,
          practitionerMembershipId: doctor(b),
        }),
        404,
        'NOT_FOUND',
      );
    });

    it('keeps an open draft working after the patient is archived', async () => {
      const encounter = await readyToSign();
      await owner.patient.update({
        where: { id: a.patientId },
        data: { archivedAt: new Date(NOW), archiveReason: 'Moved away' },
      });
      const saved = await save(encounter.id, {
        version: encounter.version,
        plan: 'Follow up',
      }).expect(200);
      await sign(encounter.id, saved.body.data.version).expect(200);
    });
  });

  describe('vital signs', () => {
    it('records a set, computes BMI and moves the encounter’s version on', async () => {
      const encounter = await started();
      const res = await addVitals(encounter.id, {
        systolicMmhg: 120,
        diastolicMmhg: 80,
        heartRateBpm: 72,
        respiratoryRate: 16,
        temperatureC: 37.2,
        oxygenSaturationPct: 98,
        weightKg: 70,
        heightCm: 175,
      }).expect(201);
      expect(res.body.data.version).toBe(2);
      expect(res.body.data.vitalSigns).toEqual([
        {
          id: expect.any(String),
          measuredAt: NOW,
          systolicMmhg: 120,
          diastolicMmhg: 80,
          heartRateBpm: 72,
          respiratoryRate: 16,
          temperatureC: 37.2,
          oxygenSaturationPct: 98,
          weightKg: 70,
          heightCm: 175,
          bmi: 22.9,
          recordedBy: {
            membershipId: member('a-nurse@example.com'),
            fullName: expect.any(String),
          },
        },
      ]);
      const partial = await addVitals(encounter.id, {
        temperatureC: 38.5,
        measuredAt: new Date(Date.parse(NOW) - HOUR).toISOString(),
      }).expect(201);
      // Oldest measurement first: the set measured an hour ago comes first.
      expect(partial.body.data.vitalSigns[0]).toMatchObject({
        temperatureC: 38.5,
        weightKg: null,
        bmi: null,
      });
    });

    it.each([
      ['a temperature out of range', { temperatureC: 45.1 }, 'temperatureC'],
      [
        'a temperature with two decimals',
        { temperatureC: 37.25 },
        'temperatureC',
      ],
      ['a fractional heart rate', { heartRateBpm: 72.5 }, 'heartRateBpm'],
      ['systolic without diastolic', { systolicMmhg: 120 }, 'diastolicMmhg'],
      [
        'systolic not above diastolic',
        { systolicMmhg: 80, diastolicMmhg: 80 },
        'diastolicMmhg',
      ],
      ['an empty set', {}, 'measurements'],
      [
        'a time in the future',
        { temperatureC: 37, measuredAt: '2026-12-07T01:00:01Z' },
        'measuredAt',
      ],
      [
        'a time 25 hours before the start',
        { temperatureC: 37, measuredAt: '2026-12-06T00:00:00Z' },
        'measuredAt',
      ],
    ])('refuses %s', async (_label, body, field) => {
      const encounter = await started();
      const res = await addVitals(encounter.id, body).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toContain(field);
      expect((await storedEncounter(encounter.id)).vitalSigns).toEqual([]);
    });

    it('allows at most 20 sets', async () => {
      const encounter = await started();
      for (let count = 0; count < 20; count += 1) {
        await addVitals(encounter.id, { heartRateBpm: 70 + count }).expect(201);
      }
      expectError(
        await addVitals(encounter.id, { heartRateBpm: 90 }),
        409,
        'CONFLICT',
      );
    });

    it('removes a set while draft, and only from its own encounter', async () => {
      const encounter = await started();
      const other = await started({ patientId: a.secondPatientId });
      const recorded = (
        await addVitals(encounter.id, { heartRateBpm: 70 }).expect(201)
      ).body.data;
      const setId = recorded.vitalSigns[0].id as string;
      expectError(await removeVitals(other.id, setId), 404, 'NOT_FOUND');
      const removed = await removeVitals(encounter.id, setId).expect(200);
      expect(removed.body.data.vitalSigns).toEqual([]);
      expect(removed.body.data.version).toBe(3);
      expectError(await removeVitals(encounter.id, setId), 404, 'NOT_FOUND');
    });
  });

  describe('diagnoses', () => {
    it('adds diagnoses with and without a code, stored in capitals', async () => {
      const encounter = await started();
      const coded = await addDiagnosis(encounter.id, {
        description: 'Acute upper respiratory infection',
        icd10Code: 'j06.9',
        isPrimary: true,
      }).expect(201);
      expect(coded.body.data.diagnoses).toEqual([
        {
          id: expect.any(String),
          icd10Code: 'J06.9',
          description: 'Acute upper respiratory infection',
          isPrimary: true,
        },
      ]);
      const free = await addDiagnosis(encounter.id, {
        description: 'Dehydration',
      }).expect(201);
      expect(free.body.data.diagnoses[1]).toMatchObject({
        icd10Code: null,
        isPrimary: false,
      });
      expect(free.body.data.version).toBe(3);
    });

    it.each([
      ['c4a.0', 'C4A.0'],
      ['t36.0x1a', 'T36.0X1A'],
      ['qa0.0101', 'QA0.0101'],
    ])(
      'accepts the ICD-10-CM code %s (a letter in the second or third place, a seventh character)',
      async (icd10Code, storedCode) => {
        const encounter = await started();
        const res = await addDiagnosis(encounter.id, {
          description: 'x',
          icd10Code,
        }).expect(201);
        expect(res.body.data.diagnoses[0].icd10Code).toBe(storedCode);
      },
    );

    it.each(['XYZ', 'J6.9', 'J06.', 'J06.12345', '06.9'])(
      'refuses the code %s',
      async (icd10Code) => {
        const encounter = await started();
        const res = await addDiagnosis(encounter.id, {
          description: 'x',
          icd10Code,
        }).expect(400);
        expect(fieldCodes(res.body)).toEqual({ icd10Code: ['INVALID_FORMAT'] });
      },
    );

    it('keeps exactly one primary: marking another moves the flag', async () => {
      const encounter = await started();
      await addDiagnosis(encounter.id, {
        description: 'First',
        isPrimary: true,
      }).expect(201);
      const second = (
        await addDiagnosis(encounter.id, {
          description: 'Second',
          isPrimary: true,
        }).expect(201)
      ).body.data;
      expect(
        second.diagnoses.map(
          (diagnosis: { description: string; isPrimary: boolean }) => [
            diagnosis.description,
            diagnosis.isPrimary,
          ],
        ),
      ).toEqual([
        ['Second', true],
        ['First', false],
      ]);
      const firstId = second.diagnoses[1].id as string;
      const moved = await changeDiagnosis(encounter.id, firstId, {
        isPrimary: true,
      }).expect(200);
      expect(
        moved.body.data.diagnoses.filter(
          (diagnosis: { isPrimary: boolean }) => diagnosis.isPrimary,
        ),
      ).toHaveLength(1);
      expect(moved.body.data.diagnoses[0].id).toBe(firstId);
    });

    it('changes and removes a diagnosis, only from its own encounter', async () => {
      const encounter = await started();
      const other = await started({ patientId: a.secondPatientId });
      const added = (
        await addDiagnosis(encounter.id, { description: 'Typo' }).expect(201)
      ).body.data;
      const diagnosisId = added.diagnoses[0].id as string;
      const changed = await changeDiagnosis(encounter.id, diagnosisId, {
        description: 'Corrected',
        icd10Code: 'R50.9',
      }).expect(200);
      expect(changed.body.data.diagnoses[0]).toMatchObject({
        description: 'Corrected',
        icd10Code: 'R50.9',
      });
      const cleared = await changeDiagnosis(encounter.id, diagnosisId, {
        icd10Code: null,
      }).expect(200);
      expect(cleared.body.data.diagnoses[0].icd10Code).toBeNull();
      expectError(
        await removeDiagnosis(other.id, diagnosisId),
        404,
        'NOT_FOUND',
      );
      const removed = await removeDiagnosis(encounter.id, diagnosisId).expect(
        200,
      );
      expect(removed.body.data.diagnoses).toEqual([]);
    });

    it('allows at most 20, and only for doctors', async () => {
      const encounter = await started();
      for (let count = 0; count < 20; count += 1) {
        await addDiagnosis(encounter.id, {
          description: `Diagnosis ${count}`,
        }).expect(201);
      }
      expectError(
        await addDiagnosis(encounter.id, { description: 'One more' }),
        409,
        'CONFLICT',
      );
      expectError(
        await addDiagnosis(encounter.id, { description: 'x' }, asNurse()),
        403,
        'FORBIDDEN',
      );
    });
  });

  describe('signing', () => {
    it('signs a draft for its practitioner and completes the linked appointment', async () => {
      const appointment = await appointmentWith();
      const encounter = await readyToSign({ appointmentId: appointment.id });
      clock.setTime('2026-12-07T01:20:00.000Z');
      const res = await sign(encounter.id, encounter.version).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'finalized',
        finalizedAt: '2026-12-07T01:20:00.000Z',
        finalizedBy: { membershipId: doctor(), fullName: expect.any(String) },
        version: encounter.version + 1,
      });
      const completed = await owner.appointment.findUniqueOrThrow({
        where: { id: appointment.id },
      });
      expect(completed).toMatchObject({ status: 'completed', version: 2 });
      const [completion] = await auditRows('appointment.completed');
      expect(completion).toMatchObject({
        entityType: 'appointment',
        entityId: appointment.id,
        changedFields: ['status'],
        actorMembershipId: doctor(),
      });
    });

    it('signs with a diagnosis and no assessment', async () => {
      const encounter = await started();
      const withDiagnosis = (
        await addDiagnosis(encounter.id, {
          description: 'Hypertension',
        }).expect(201)
      ).body.data;
      await sign(encounter.id, withDiagnosis.version).expect(200);
    });

    it('leaves an appointment cancelled meanwhile alone', async () => {
      const appointment = await appointmentWith();
      const encounter = await readyToSign({ appointmentId: appointment.id });
      await owner.appointment.update({
        where: { id: appointment.id },
        data: {
          status: 'cancelled',
          cancelledAt: new Date(NOW),
          cancelReason: 'Desk mistake',
        },
      });
      await sign(encounter.id, encounter.version).expect(200);
      expect(
        (
          await owner.appointment.findUniqueOrThrow({
            where: { id: appointment.id },
          })
        ).status,
      ).toBe('cancelled');
    });

    it('refuses another doctor, the nurse, an incomplete note and a stale version', async () => {
      const encounter = await readyToSign();
      expectError(
        await sign(encounter.id, encounter.version, asDoctor2()),
        403,
        'NOT_ENCOUNTER_PRACTITIONER',
      );
      expectError(
        await sign(encounter.id, encounter.version, asNurse()),
        403,
        'FORBIDDEN',
      );
      expectError(
        await sign(encounter.id, encounter.version - 1),
        409,
        'VERSION_CONFLICT',
      );
      const blank = await started({ patientId: a.secondPatientId });
      const blankSaved = (
        await save(blank.id, { version: 1, assessment: '   ' }).expect(200)
      ).body.data;
      expectError(
        await sign(blank.id, blankSaved.version),
        422,
        'ENCOUNTER_INCOMPLETE',
      );
      expect((await storedEncounter(encounter.id)).status).toBe('draft');
    });

    it('a diagnosis sent while the doctor signs is either signed in or refused, never added after the check', async () => {
      for (let round = 0; round < 20; round += 1) {
        const encounter = await readyToSign({
          patientId: round % 2 === 0 ? a.patientId : a.secondPatientId,
        });
        const [signed, diagnosed] = await Promise.all([
          sign(encounter.id, encounter.version),
          addDiagnosis(encounter.id, { description: `Race ${round}` }),
        ]);
        const stored = await storedEncounter(encounter.id);
        if (signed.status === 200) {
          expectError(diagnosed, 409, 'RECORD_FINALIZED');
          expect(stored).toMatchObject({ status: 'finalized', diagnoses: [] });
        } else {
          expectError(signed, 409, 'VERSION_CONFLICT');
          expect(diagnosed.status).toBe(201);
          expect(stored.status).toBe('draft');
          expect(stored.diagnoses).toHaveLength(1);
        }
      }
    });

    it('nothing about a signed consultation can change afterwards', async () => {
      const encounter = await readyToSign();
      const withChildren = (
        await addVitals(encounter.id, { heartRateBpm: 70 }).expect(201)
      ).body.data;
      const diagnosed = (
        await addDiagnosis(encounter.id, { description: 'Flu' }).expect(201)
      ).body.data;
      const signed = (await sign(encounter.id, diagnosed.version).expect(200))
        .body.data;
      const before = await storedEncounter(encounter.id);
      const setId = withChildren.vitalSigns[0].id as string;
      const diagnosisId = diagnosed.diagnoses[0].id as string;
      for (const res of [
        await save(encounter.id, { version: signed.version, plan: 'x' }),
        await save(encounter.id, { version: 1, plan: 'x' }),
        await addVitals(encounter.id, { heartRateBpm: 80 }),
        await removeVitals(encounter.id, setId),
        await addDiagnosis(encounter.id, { description: 'x' }),
        await changeDiagnosis(encounter.id, diagnosisId, { description: 'x' }),
        await removeDiagnosis(encounter.id, diagnosisId),
      ]) {
        expectError(res, 409, 'RECORD_FINALIZED');
      }
      for (const res of [
        await sign(encounter.id, signed.version),
        await voidEncounter(encounter.id, {
          version: signed.version,
          reason: 'x',
        }),
      ]) {
        expectError(res, 409, 'CONFLICT');
      }
      expect(await storedEncounter(encounter.id)).toEqual(before);
    });
  });

  describe('amendments', () => {
    it('appends an amendment with its author and leaves the record unchanged', async () => {
      const encounter = await readyToSign();
      const signed = (await sign(encounter.id, encounter.version).expect(200))
        .body.data;
      const res = await amend(encounter.id, {
        text: 'The cough started five days ago, not three.',
        reason: 'Patient corrected the history',
      }).expect(201);
      expect(res.body.data.amendments).toEqual([
        {
          id: expect.any(String),
          text: 'The cough started five days ago, not three.',
          reason: 'Patient corrected the history',
          author: { membershipId: doctor(), fullName: expect.any(String) },
          createdAt: NOW,
        },
      ]);
      expect(res.body.data).toMatchObject({
        status: 'finalized',
        version: signed.version,
        assessment: 'Viral upper respiratory infection',
      });
      await amend(
        encounter.id,
        { text: 'Second doctor note', reason: 'Review' },
        asDoctor2(),
      ).expect(201);
      await amend(
        encounter.id,
        { text: 'Owner who is a doctor', reason: 'Review' },
        as(a, 'a-doctor-owner@example.com'),
      ).expect(201);
      expectError(
        await amend(encounter.id, { text: 'x', reason: 'x' }, asNurse()),
        403,
        'FORBIDDEN',
      );
      expect((await storedEncounter(encounter.id)).amendments).toHaveLength(3);
    });

    it('refuses an amendment on a draft or a voided consultation, and without text or reason', async () => {
      const draft = await started();
      expectError(
        await amend(draft.id, { text: 'x', reason: 'x' }),
        409,
        'CONFLICT',
      );
      await voidEncounter(draft.id, { version: 1, reason: 'Mistake' }).expect(
        200,
      );
      expectError(
        await amend(draft.id, { text: 'x', reason: 'x' }),
        409,
        'CONFLICT',
      );
      const signedEncounter = await readyToSign({
        patientId: a.secondPatientId,
      });
      await sign(signedEncounter.id, signedEncounter.version).expect(200);
      for (const body of [
        { text: '', reason: 'x' },
        { text: 'x', reason: '  ' },
        { text: 'x'.repeat(5_001), reason: 'x' },
        { text: 'x' },
      ]) {
        await amend(signedEncounter.id, body).expect(400);
      }
    });
  });

  describe('voiding', () => {
    it('voids a draft, keeps the appointment checked in and refuses any later change', async () => {
      const appointment = await appointmentWith();
      const encounter = await started({ appointmentId: appointment.id });
      clock.setTime('2026-12-07T01:05:00.000Z');
      const res = await voidEncounter(encounter.id, {
        version: 1,
        reason: 'Started for the wrong patient',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'voided',
        voidedAt: '2026-12-07T01:05:00.000Z',
        voidReason: 'Started for the wrong patient',
        version: 2,
      });
      expect(
        (
          await owner.appointment.findUniqueOrThrow({
            where: { id: appointment.id },
          })
        ).status,
      ).toBe('checked_in');
      expectError(
        await save(encounter.id, { version: 2, plan: 'x' }),
        409,
        'RECORD_FINALIZED',
      );
      expectError(
        await addVitals(encounter.id, { heartRateBpm: 70 }),
        409,
        'RECORD_FINALIZED',
      );
      expectError(await sign(encounter.id, 2), 409, 'CONFLICT');
    });

    it('needs a reason and the current version, and only the doctor voids', async () => {
      const encounter = await started();
      await voidEncounter(encounter.id, { version: 1 }).expect(400);
      await voidEncounter(encounter.id, { version: 1, reason: ' ' }).expect(
        400,
      );
      expectError(
        await voidEncounter(encounter.id, { version: 2, reason: 'x' }),
        409,
        'VERSION_CONFLICT',
      );
      expectError(
        await voidEncounter(
          encounter.id,
          { version: 1, reason: 'x' },
          asNurse(),
        ),
        403,
        'FORBIDDEN',
      );
    });
  });

  describe('reads', () => {
    it('gets a consultation in every status', async () => {
      const draft = await started();
      const signed = await readyToSign({ patientId: a.secondPatientId });
      await sign(signed.id, signed.version).expect(200);
      const voided = await started();
      await voidEncounter(voided.id, { version: 1, reason: 'x' }).expect(200);
      for (const [id, status] of [
        [draft.id, 'draft'],
        [signed.id, 'finalized'],
        [voided.id, 'voided'],
      ]) {
        const res = await getEncounter(id!).expect(200);
        expect(res.body.data.status).toBe(status);
      }
      expectError(await getEncounter(MISSING), 404, 'NOT_FOUND');
    });

    it('lists a patient’s history newest first with every diagnosis, voided only on request', async () => {
      const older = await readyToSign();
      await addDiagnosis(older.id, { description: 'Secondary' }).expect(201);
      const withPrimary = (
        await addDiagnosis(older.id, {
          description: 'Main',
          icd10Code: 'J06.9',
          isPrimary: true,
        }).expect(201)
      ).body.data;
      await sign(older.id, withPrimary.version).expect(200);
      clock.setTime('2026-12-07T03:00:00.000Z');
      const voided = await started();
      await voidEncounter(voided.id, { version: 1, reason: 'x' }).expect(200);
      clock.setTime('2026-12-07T04:00:00.000Z');
      const newest = await started();
      await save(
        newest.id,
        { version: 1, chiefComplaint: 'Headache' },
        asNurse(),
      ).expect(200);

      const res = await history(a.patientId).expect(200);
      expect(res.body.meta).toMatchObject({ totalItems: 2 });
      expect(res.body.data.map((row: { id: string }) => row.id)).toEqual([
        newest.id,
        older.id,
      ]);
      expect(res.body.data[0]).toMatchObject({
        status: 'draft',
        chiefComplaint: 'Headache',
        diagnoses: [],
        amendmentCount: 0,
        branch: { id: a.branchId, name: 'Main' },
        practitioner: { membershipId: doctor() },
      });
      expect(res.body.data[1].diagnoses).toEqual([
        { icd10Code: 'J06.9', description: 'Main', isPrimary: true },
        { icd10Code: null, description: 'Secondary', isPrimary: false },
      ]);
      const withVoided = await history(a.patientId, {
        includeVoided: 'true',
      }).expect(200);
      expect(withVoided.body.data.map((row: { id: string }) => row.id)).toEqual(
        [newest.id, voided.id, older.id],
      );
      expectError(await history(MISSING), 404, 'NOT_FOUND');
    });

    it('lists an archived patient’s history', async () => {
      await started();
      await owner.patient.update({
        where: { id: a.patientId },
        data: { archivedAt: new Date(NOW), archiveReason: 'Moved away' },
      });
      expect((await history(a.patientId).expect(200)).body.data).toHaveLength(
        1,
      );
    });

    it('finds the consultation of an appointment and a doctor’s drafts, without clinical text', async () => {
      const appointment = await appointmentWith();
      const forAppointment = await started({ appointmentId: appointment.id });
      await save(forAppointment.id, {
        version: 1,
        chiefComplaint: 'COMPLAINT-MARKER',
        assessment: 'NOTE-MARKER',
      }).expect(200);
      const signed = await readyToSign({ patientId: a.secondPatientId });
      await sign(signed.id, signed.version).expect(200);

      const byAppointment = await listEncounters({
        appointmentId: appointment.id,
      }).expect(200);
      expect(
        byAppointment.body.data.map((row: { id: string }) => row.id),
      ).toEqual([forAppointment.id]);
      expect(Object.keys(byAppointment.body.data[0]).sort()).toEqual(
        SUMMARY_KEYS,
      );
      expect(JSON.stringify(byAppointment.body)).not.toMatch(/MARKER/);

      const drafts = await listEncounters({
        practitionerMembershipId: doctor(),
        status: 'draft',
      }).expect(200);
      expect(drafts.body.data.map((row: { id: string }) => row.id)).toEqual([
        forAppointment.id,
      ]);
      expect(drafts.body.meta).toMatchObject({ totalItems: 1 });

      const res = await listEncounters({}).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
    });
  });

  describe('medical-record read logging', () => {
    it('logs each read of a consultation and of a history, with the reader', async () => {
      const encounter = await started();
      await getEncounter(encounter.id).expect(200);
      await getEncounter(encounter.id, asNurse()).expect(200);
      await history(a.patientId).expect(200);
      const views = await auditRows('encounter.viewed');
      expect(views.map((row) => row.actorMembershipId)).toEqual([
        doctor(),
        member('a-nurse@example.com'),
      ]);
      expect(views[0]).toMatchObject({
        entityType: 'encounter',
        entityId: encounter.id,
        tenantId: a.tenantId,
        changedFields: [],
      });
      const historyViews = await auditRows('patient.history_viewed');
      expect(historyViews).toEqual([
        expect.objectContaining({
          entityType: 'patient',
          entityId: a.patientId,
          actorMembershipId: doctor(),
        }),
      ]);
    });

    it('does not log the summary list or the answers to writes', async () => {
      const encounter = await started();
      await save(encounter.id, { version: 1, plan: 'x' }).expect(200);
      await listEncounters({ practitionerMembershipId: doctor() }).expect(200);
      expect(await auditRows('encounter.viewed')).toEqual([]);
    });

    it.each([
      'a-recep@example.com',
      'a-admin@example.com',
      'a-owner@example.com',
    ])(
      '%s cannot read a consultation, and nothing is logged',
      async (email) => {
        const encounter = await started();
        expectError(
          await getEncounter(encounter.id, as(a, email)),
          403,
          'FORBIDDEN',
        );
        expectError(
          await history(a.patientId, {}, as(a, email)),
          403,
          'FORBIDDEN',
        );
        expectError(
          await listEncounters(
            { practitionerMembershipId: doctor() },
            as(a, email),
          ),
          403,
          'FORBIDDEN',
        );
        expect(await auditRows('encounter.viewed')).toEqual([]);
        expect(await auditRows('patient.history_viewed')).toEqual([]);
      },
    );

    it('a read that cannot be logged fails and returns no record', async () => {
      const encounter = await started();
      await save(encounter.id, {
        version: 1,
        assessment: 'NOTE-MARKER',
      }).expect(200);
      await owner.$executeRawUnsafe(
        `REVOKE INSERT ON audit_logs FROM doctayo_app`,
      );
      try {
        for (const res of [
          await getEncounter(encounter.id),
          await history(a.patientId),
        ]) {
          expectError(res, 500, 'INTERNAL_ERROR');
          expect(res.body.data).toBeUndefined();
          expect(JSON.stringify(res.body)).not.toMatch(/MARKER/);
        }
      } finally {
        await owner.$executeRawUnsafe(
          `GRANT INSERT ON audit_logs TO doctayo_app`,
        );
      }
    });
  });

  describe('idempotency', () => {
    it.each([
      ['starting', async () => ({ path: '/encounters', body: startBody() })],
      [
        'vital signs',
        async () => ({
          path: `/encounters/${(await started()).id}/vital-signs`,
          body: { heartRateBpm: 70 },
        }),
      ],
      [
        'an amendment',
        async () => {
          const encounter = await readyToSign({ patientId: a.secondPatientId });
          await sign(encounter.id, encounter.version).expect(200);
          return {
            path: `/encounters/${encounter.id}/amendments`,
            body: { text: 'Added later', reason: 'Review' },
          };
        },
      ],
    ])('creates once for a repeated key: %s', async (_label, prepare) => {
      const { path, body } = await prepare();
      const before = await owner.encounter.findMany({
        include: { vitalSigns: true, amendments: true },
      });
      const sendWithKey = () =>
        send(
          'post',
          path,
          body,
          path.endsWith('amendments') ? asDoctor() : asNurse(),
        ).set('Idempotency-Key', 'key-1');
      const first = await sendWithKey().expect(201);
      const again = await sendWithKey().expect(201);
      expect(again.body).toEqual(first.body);
      const after = await owner.encounter.findMany({
        include: { vitalSigns: true, amendments: true },
      });
      const rows = (list: typeof before) =>
        list.length +
        list.reduce(
          (sum, row) => sum + row.vitalSigns.length + row.amendments.length,
          0,
        );
      expect(rows(after)).toBe(rows(before) + 1);
    });
  });

  describe('audit, logs and caching', () => {
    it('records every write with field names only, never clinical text', async () => {
      const appointment = await appointmentWith();
      const encounter = await started({ appointmentId: appointment.id });
      const saved = (
        await save(encounter.id, {
          version: 1,
          chiefComplaint: 'COMPLAINT-MARKER',
          assessment: 'NOTE-MARKER',
        }).expect(200)
      ).body.data;
      const withVitals = (
        await addVitals(encounter.id, {
          temperatureC: 38,
          heartRateBpm: 90,
        }).expect(201)
      ).body.data;
      const withDiagnosis = (
        await addDiagnosis(encounter.id, {
          description: 'DIAGNOSIS-MARKER',
          icd10Code: 'A90',
        }).expect(201)
      ).body.data;
      await sign(encounter.id, withDiagnosis.version).expect(200);
      await amend(encounter.id, {
        text: 'AMENDMENT-MARKER',
        reason: 'REASON-MARKER',
      }).expect(201);
      expect(saved.version).toBe(2);
      expect(withVitals.version).toBe(3);

      const byAction = async (action: string) => (await auditRows(action))[0];
      expect(await byAction('encounter.started')).toMatchObject({
        entityType: 'encounter',
        entityId: encounter.id,
        actorMembershipId: member('a-nurse@example.com'),
        changedFields: [
          'appointmentId',
          'branchId',
          'patientId',
          'practitionerMembershipId',
        ],
      });
      expect((await byAction('encounter.updated'))?.changedFields).toEqual([
        'assessment',
        'chiefComplaint',
      ]);
      expect(
        (await byAction('encounter.vital_signs_recorded'))?.changedFields,
      ).toEqual(['heartRateBpm', 'temperatureC']);
      expect(
        (await byAction('encounter.diagnosis_added'))?.changedFields,
      ).toEqual(['description', 'icd10Code']);
      expect((await byAction('encounter.signed'))?.changedFields).toEqual([
        'finalizedAt',
        'status',
      ]);
      expect((await byAction('encounter.amended'))?.changedFields).toEqual([
        'reason',
        'text',
      ]);
      const everyRow = await owner.auditLog.findMany();
      expect(JSON.stringify(everyRow, (_, value) => String(value))).not.toMatch(
        /MARKER/,
      );
    });

    it('records removals, changes and a void', async () => {
      const encounter = await started();
      const withVitals = (
        await addVitals(encounter.id, { heartRateBpm: 70 }).expect(201)
      ).body.data;
      await removeVitals(encounter.id, withVitals.vitalSigns[0].id).expect(200);
      const withDiagnosis = (
        await addDiagnosis(encounter.id, { description: 'x' }).expect(201)
      ).body.data;
      const diagnosisId = withDiagnosis.diagnoses[0].id as string;
      await changeDiagnosis(encounter.id, diagnosisId, {
        isPrimary: true,
      }).expect(200);
      const removed = (
        await removeDiagnosis(encounter.id, diagnosisId).expect(200)
      ).body.data;
      await voidEncounter(encounter.id, {
        version: removed.version,
        reason: 'VOID-MARKER',
      }).expect(200);
      for (const [action, fields] of [
        ['encounter.vital_signs_removed', ['heartRateBpm']],
        ['encounter.diagnosis_changed', ['isPrimary']],
        ['encounter.diagnosis_removed', ['description', 'isPrimary']],
        ['encounter.voided', ['status', 'voidReason']],
      ] as const) {
        expect((await auditRows(action))[0]?.changedFields, action).toEqual(
          fields,
        );
      }
    });

    it('keeps complaints, notes, diagnoses and amendments out of the logs', async () => {
      const capture = captureOutput();
      try {
        const encounter = await started();
        const saved = (
          await save(encounter.id, {
            version: 1,
            chiefComplaint: 'COMPLAINT-MARKER',
            subjective: 'NOTE-MARKER',
          }).expect(200)
        ).body.data;
        await save(encounter.id, {
          version: saved.version,
          subjective: 'NOTE-MARKER'.repeat(3_000),
        }).expect(400);
        const diagnosed = (
          await addDiagnosis(encounter.id, {
            description: 'DIAGNOSIS-MARKER',
          }).expect(201)
        ).body.data;
        await addDiagnosis(encounter.id, {
          description: 'DIAGNOSIS-MARKER',
          icd10Code: 'bad',
        }).expect(400);
        await sign(encounter.id, diagnosed.version).expect(200);
        await amend(encounter.id, {
          text: 'AMENDMENT-MARKER',
          reason: 'x',
        }).expect(201);
        await getEncounter(encounter.id).expect(200);
      } finally {
        capture.restore();
      }
      expect(capture.text()).toContain('request completed');
      expect(capture.text()).not.toMatch(
        /COMPLAINT-MARKER|NOTE-MARKER|DIAGNOSIS-MARKER|AMENDMENT-MARKER|PatientMarker/,
      );
    });

    it('never lets a response be cached', async () => {
      const encounter = await started();
      for (const res of [
        await getEncounter(encounter.id),
        await history(a.patientId),
        await listEncounters({ practitionerMembershipId: doctor() }),
        await start(startBody({ patientId: a.secondPatientId })),
        await save(encounter.id, { version: 1, plan: 'x' }),
      ]) {
        expect(res.headers['cache-control']).toBe('no-store');
      }
    });
  });

  describe('isolation', () => {
    it('hides every consultation of another clinic and changes nothing there', async () => {
      const foreign = await started({}, asDoctorB(), b);
      const foreignVitals = (
        await addVitals(foreign.id, { heartRateBpm: 70 }, asDoctorB()).expect(
          201,
        )
      ).body.data;
      const foreignDiagnosis = (
        await addDiagnosis(
          foreign.id,
          { description: 'x' },
          asDoctorB(),
        ).expect(201)
      ).body.data;
      const before = await storedEncounter(foreign.id);
      const own = await started();
      const setId = foreignVitals.vitalSigns[0].id as string;
      const diagnosisId = foreignDiagnosis.diagnoses[0].id as string;
      for (const res of [
        await getEncounter(foreign.id),
        await history(b.patientId),
        await save(foreign.id, { version: 3, plan: 'x' }),
        await addVitals(foreign.id, { heartRateBpm: 70 }),
        await removeVitals(foreign.id, setId),
        await removeVitals(own.id, setId),
        await addDiagnosis(foreign.id, { description: 'x' }),
        await changeDiagnosis(foreign.id, diagnosisId, { description: 'x' }),
        await changeDiagnosis(own.id, diagnosisId, { description: 'x' }),
        await removeDiagnosis(foreign.id, diagnosisId),
        await sign(foreign.id, 3),
        await amend(foreign.id, { text: 'x', reason: 'x' }),
        await voidEncounter(foreign.id, { version: 3, reason: 'x' }),
      ]) {
        expectError(res, 404, 'NOT_FOUND');
      }
      expect(await storedEncounter(foreign.id)).toEqual(before);
      const listed = await listEncounters({
        practitionerMembershipId: doctor(b),
      }).expect(200);
      expect(listed.body.data).toEqual([]);
    });

    it('shows a member of two clinics only the active one', async () => {
      const inA = await started();
      const inB = await started({}, asDoctorB(), b);
      const sharedInB = as(b, 'm@example.com');
      expectError(await getEncounter(inA.id, sharedInB), 404, 'NOT_FOUND');
      await getEncounter(inB.id, sharedInB).expect(200);
      await getEncounter(inA.id, as(a, 'm@example.com')).expect(200);
    });
  });
});
