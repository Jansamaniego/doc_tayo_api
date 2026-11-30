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
/** Monday 7 December 2026, 08:00 in Manila. */
const NOW = '2026-12-07T00:00:00.000Z';
const TODAY = '2026-12-07';
/** An instant at a Manila wall-clock time. */
const manila = (clockTime: string, date = TODAY) =>
  `${date}T${clockTime}:00+08:00`;
const iso = (instant: string) => new Date(instant).toISOString();

const APPOINTMENT_KEYS = [
  'branchId',
  'cancelReason',
  'cancelledAt',
  'checkedInAt',
  'createdAt',
  'endsAt',
  'id',
  'kind',
  'patient',
  'practitioner',
  'reason',
  'service',
  'startsAt',
  'status',
  'updatedAt',
  'version',
];

interface Clinic extends SeededClinic {
  patientId: string;
  secondPatientId: string;
  serviceId: string;
}

interface AppointmentBody {
  id: string;
  version: number;
  status: string;
  startsAt: string;
  endsAt: string;
}

/** Appointments, sub-phase 5.3 (plans/04-appointments.md §11), real PostgreSQL. */
describe('appointments (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  const clock = new TestClock(new Date(NOW));
  let a: Clinic;
  let b: Clinic;
  let sharedUserId: string;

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
    email: string,
    number: number,
    names: { firstName: string; lastName: string },
  ) {
    const { membershipId } = clinic.members[email]!;
    return (
      await owner.patient.create({
        data: {
          ...names,
          tenantId: clinic.tenantId,
          patientNumber: `P-${String(number).padStart(6, '0')}`,
          phone: '+639171234567',
          createdByMembershipId: membershipId,
          updatedByMembershipId: membershipId,
        },
      })
    ).id;
  }

  async function seedAppointmentClinic(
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
    const ownerEmail = members[0]!.email;
    const patientId = await addPatient(clinic, ownerEmail, 1, {
      firstName: 'Juana',
      lastName: 'PatientMarker',
    });
    const secondPatientId = await addPatient(clinic, ownerEmail, 2, {
      firstName: 'Pedro',
      lastName: 'Other',
    });
    const service = await owner.service.create({
      data: {
        tenantId: clinic.tenantId,
        name: 'Follow-up',
        defaultDurationMinutes: 15,
      },
    });
    return { ...clinic, patientId, secondPatientId, serviceId: service.id };
  }

  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    clock.setTime(NOW);
    await resetTenancyData(owner);
    sharedUserId = (
      await owner.user.create({
        data: { email: 'm@example.com', fullName: 'M', status: 'active' },
      })
    ).id;
    a = await seedAppointmentClinic(
      'clinic-a',
      [
        { email: 'a-owner@example.com', roles: ['owner'] },
        { email: 'a-admin@example.com', roles: ['clinic_admin'] },
        { email: 'a-doctor@example.com', roles: ['doctor'] },
        { email: 'a-doctor2@example.com', roles: ['doctor'] },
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
        { email: 'a-gone@example.com' },
        { email: 'a-inactive@example.com', isActive: false },
      ],
    );
    b = await seedAppointmentClinic(
      'clinic-b',
      [
        { email: 'b-owner@example.com', roles: ['owner'] },
        { email: 'b-doctor@example.com', roles: ['doctor'] },
        {
          email: 'm@example.com',
          roles: ['receptionist'],
          userId: sharedUserId,
        },
      ],
      [{ email: 'b-doctor@example.com' }],
    );
  });

  const http = () => request(app.getHttpServer());
  const as = (clinic: SeededClinic, email: string) =>
    bearer(clinic.members[email]!.userId, clinic.tenantId);
  const asRecep = () => as(a, 'a-recep@example.com');
  const asOwnerB = () => as(b, 'b-owner@example.com');
  const doctor = (email = 'a-doctor@example.com', clinic: Clinic = a) =>
    clinic.members[email]!.membershipId;

  const get = (path: string, query: object = {}, token = asRecep()) =>
    http().get(`${API}${path}`).query(query).set('Authorization', token);
  const book = (body: object, token = asRecep()) =>
    http().post(`${API}/appointments`).set('Authorization', token).send(body);
  const patch = (id: string, body: object, token = asRecep()) =>
    http()
      .patch(`${API}/appointments/${id}`)
      .set('Authorization', token)
      .send(body);
  const act = (
    id: string,
    action: 'check-in' | 'cancel' | 'no-show',
    body: object,
    token = asRecep(),
  ) =>
    http()
      .post(`${API}/appointments/${id}/${action}`)
      .set('Authorization', token)
      .send(body);
  const list = (query: object = {}, token = asRecep()) =>
    get('/appointments', { branchId: a.branchId, ...query }, token);

  const scheduled = (
    extra: Record<string, unknown> = {},
    clinic: Clinic = a,
  ) => ({
    kind: 'scheduled',
    branchId: clinic.branchId,
    patientId: clinic.patientId,
    practitionerMembershipId: doctor(
      clinic === a ? 'a-doctor@example.com' : 'b-doctor@example.com',
      clinic,
    ),
    startsAt: manila('09:00'),
    endsAt: manila('09:30'),
    ...extra,
  });
  const walkIn = (extra: Record<string, unknown> = {}) => ({
    kind: 'walk_in',
    branchId: a.branchId,
    patientId: a.patientId,
    practitionerMembershipId: doctor(),
    ...extra,
  });
  const booked = async (
    body: object = scheduled(),
    token = asRecep(),
  ): Promise<AppointmentBody> =>
    (await book(body, token).expect(201)).body.data;
  const bookedAt = (
    from: string,
    to: string,
    extra: Record<string, unknown> = {},
    date = TODAY,
  ) =>
    booked(
      scheduled({
        startsAt: manila(from, date),
        endsAt: manila(to, date),
        ...extra,
      }),
    );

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
  const appointmentCount = () => owner.appointment.count();
  const auditRows = (action: string) =>
    owner.auditLog.findMany({ where: { action } });

  describe('booking', () => {
    it('books a scheduled appointment with only the documented fields', async () => {
      const res = await book(
        scheduled({ serviceId: a.serviceId, reason: 'Follow-up on results' }),
      ).expect(201);
      expect(Object.keys(res.body.data).sort()).toEqual(APPOINTMENT_KEYS);
      const profile = await owner.practitionerProfile.findFirstOrThrow({
        where: { membershipId: doctor() },
      });
      expect(res.body.data).toMatchObject({
        kind: 'scheduled',
        status: 'scheduled',
        branchId: a.branchId,
        startsAt: iso(manila('09:00')),
        endsAt: iso(manila('09:30')),
        reason: 'Follow-up on results',
        checkedInAt: null,
        cancelledAt: null,
        cancelReason: null,
        version: 1,
      });
      expect(res.body.data.patient).toEqual({
        id: a.patientId,
        patientNumber: 'P-000001',
        firstName: 'Juana',
        lastName: 'PatientMarker',
      });
      expect(res.body.data.practitioner).toEqual({
        membershipId: doctor(),
        profileId: profile.id,
        displayName: 'Dr. a-doctor@example.com',
      });
      expect(res.body.data.service).toEqual({
        id: a.serviceId,
        name: 'Follow-up',
      });
    });

    it('has no service and no reason when none is sent, and a blank reason is none', async () => {
      const res = await book(scheduled({ reason: '   ' })).expect(201);
      expect(res.body.data).toMatchObject({ service: null, reason: null });
    });

    it('accepts any zone offset and stores the instant', async () => {
      const res = await book(
        scheduled({
          startsAt: '2026-12-07T01:00:00.000Z',
          endsAt: '2026-12-07T01:30Z',
        }),
      ).expect(201);
      expect(res.body.data.startsAt).toBe(iso(manila('09:00')));
    });

    it('registers a walk-in as checked in, starting now, ending after the service duration', async () => {
      const res = await book(walkIn({ serviceId: a.serviceId })).expect(201);
      expect(res.body.data).toMatchObject({
        kind: 'walk_in',
        status: 'checked_in',
        startsAt: NOW,
        checkedInAt: NOW,
        endsAt: new Date(Date.parse(NOW) + 15 * MINUTE).toISOString(),
        version: 1,
      });
    });

    it('estimates 30 minutes for a walk-in without a service', async () => {
      const res = await book(walkIn()).expect(201);
      expect(res.body.data.endsAt).toBe(
        new Date(Date.parse(NOW) + 30 * MINUTE).toISOString(),
      );
    });

    it.each(['startsAt', 'endsAt'])(
      'refuses a walk-in that sends %s',
      async (field) => {
        const res = await book(walkIn({ [field]: manila('09:00') })).expect(
          400,
        );
        expect(Object.keys(fieldCodes(res.body))).toEqual([field]);
        expect(await appointmentCount()).toBe(0);
      },
    );

    it.each(['startsAt', 'endsAt'])(
      'requires %s for a scheduled booking',
      async (field) => {
        const res = await book(scheduled({ [field]: undefined })).expect(400);
        expect(Object.keys(fieldCodes(res.body))).toEqual([field]);
      },
    );

    it.each([
      ['without a zone offset', { startsAt: '2026-12-07T09:00:00' }],
      ['as a date only', { startsAt: '2026-12-07' }],
      ['with seconds', { startsAt: '2026-12-07T09:00:30+08:00' }],
      ['with milliseconds', { startsAt: '2026-12-07T09:00:00.500+08:00' }],
      ['on an impossible date', { startsAt: '2026-02-30T09:00:00+08:00' }],
      ['with hour 24', { startsAt: '2026-12-07T24:00:00+08:00' }],
    ])('refuses a start time %s', async (_label, extra) => {
      const res = await book(scheduled(extra)).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toEqual(['startsAt']);
    });

    it.each([
      [
        'ending when it starts',
        { endsAt: manila('09:00') },
        'endsAt',
        'INVALID_VALUE',
      ],
      [
        'longer than 8 hours',
        { endsAt: manila('17:01') },
        'endsAt',
        'OUT_OF_RANGE',
      ],
      [
        'already over',
        { startsAt: manila('07:00'), endsAt: manila('07:30') },
        'endsAt',
        'OUT_OF_RANGE',
      ],
      [
        '367 days ahead',
        {
          startsAt: manila('09:00', '2027-12-09'),
          endsAt: manila('09:30', '2027-12-09'),
        },
        'startsAt',
        'OUT_OF_RANGE',
      ],
    ])('refuses an appointment %s', async (_label, extra, field, code) => {
      const res = await book(scheduled(extra)).expect(400);
      expect(fieldCodes(res.body)).toEqual({ [field]: [code] });
      expect(await appointmentCount()).toBe(0);
    });

    it('accepts exactly 8 hours, and a reason of 200 characters', async () => {
      await book(
        scheduled({ endsAt: manila('17:00'), reason: 'r'.repeat(200) }),
      ).expect(201);
    });

    it.each([
      ['reason', 'r'.repeat(201)],
      ['kind', 'telemedicine'],
      ['patientId', 'not-a-uuid'],
    ])('refuses a bad %s', async (field, value) => {
      const res = await book(scheduled({ [field]: value })).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toContain(field);
    });

    it.each([
      ['status', 'completed'],
      ['tenantId', MISSING],
      ['checkedInAt', NOW],
      ['cancelledAt', NOW],
      ['version', 7],
      ['createdByMembershipId', MISSING],
      ['unknown', 'x'],
    ])('does not accept %s in a booking', async (field, value) => {
      const res = await book(scheduled({ [field]: value })).expect(400);
      expect(fieldCodes(res.body)).toEqual({ [field]: ['UNKNOWN_FIELD'] });
      expect(await appointmentCount()).toBe(0);
    });
  });

  describe('booking rules', () => {
    it('refuses an inactive branch and an inactive service', async () => {
      await owner.service.update({
        where: { id: a.serviceId },
        data: { isActive: false },
      });
      const inactiveService = await book(
        scheduled({ serviceId: a.serviceId }),
      ).expect(400);
      expect(fieldCodes(inactiveService.body)).toEqual({
        serviceId: ['INVALID_VALUE'],
      });
      await owner.branch.update({
        where: { id: a.branchId },
        data: { isActive: false },
      });
      const inactiveBranch = await book(scheduled()).expect(400);
      expect(fieldCodes(inactiveBranch.body)).toEqual({
        branchId: ['INVALID_VALUE'],
      });
      expect(await appointmentCount()).toBe(0);
    });

    it.each([
      ['a member without a profile', 'a-recep@example.com'],
      ['an inactive profile', 'a-inactive@example.com'],
      ['a suspended member', 'a-gone@example.com'],
    ])('refuses %s as the practitioner', async (_label, email) => {
      const res = await book(
        scheduled({ practitionerMembershipId: doctor(email) }),
      );
      expectError(res, 422, 'NOT_A_PRACTITIONER');
      expect(await appointmentCount()).toBe(0);
    });

    it('refuses an archived patient', async () => {
      await owner.patient.update({
        where: { id: a.patientId },
        data: { archivedAt: new Date(NOW), archiveReason: 'Moved' },
      });
      expectError(await book(scheduled()), 409, 'PATIENT_ARCHIVED');
      expectError(await book(walkIn()), 409, 'PATIENT_ARCHIVED');
    });

    it.each([
      'branchId',
      'patientId',
      'practitionerMembershipId',
      'serviceId',
    ] as const)(
      'answers 404 for another clinic’s or an unknown %s, writing nothing',
      async (field) => {
        const foreignId = {
          branchId: b.branchId,
          patientId: b.patientId,
          practitionerMembershipId: doctor('b-doctor@example.com', b),
          serviceId: b.serviceId,
        }[field];
        for (const id of [foreignId, MISSING]) {
          expectError(await book(scheduled({ [field]: id })), 404, 'NOT_FOUND');
        }
        expect(await appointmentCount()).toBe(0);
      },
    );
  });

  describe('double booking', () => {
    it.each([
      ['the same slot', '09:00', '09:30'],
      ['the end of it', '09:15', '09:45'],
      ['the start of it', '08:45', '09:15'],
      ['inside it', '09:10', '09:20'],
      ['around it', '08:30', '10:00'],
    ])('refuses a booking over %s', async (_label, from, to) => {
      await booked();
      const res = await book(
        scheduled({
          patientId: a.secondPatientId,
          startsAt: manila(from),
          endsAt: manila(to),
        }),
      );
      expectError(res, 409, 'APPOINTMENT_OVERLAP');
      expect(await appointmentCount()).toBe(1);
    });

    it('allows back-to-back appointments', async () => {
      await booked();
      await bookedAt('09:30', '10:00');
      await bookedAt('08:30', '09:00');
    });

    it('allows another practitioner at the same time, even for the same patient', async () => {
      await booked();
      await booked(
        scheduled({
          practitionerMembershipId: doctor('a-doctor2@example.com'),
        }),
      );
    });

    it('refuses the same practitioner at another branch', async () => {
      await booked();
      const annex = await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Annex' },
      });
      expectError(
        await book(scheduled({ branchId: annex.id })),
        409,
        'APPOINTMENT_OVERLAP',
      );
    });

    it('walk-ins never take a slot', async () => {
      clock.setTime(manila('09:05'));
      await booked(walkIn());
      await bookedAt('09:10', '09:40');
      await booked(walkIn({ patientId: a.secondPatientId }));
    });

    it('a checked-in appointment still holds its slot', async () => {
      const appointment = await booked();
      await act(appointment.id, 'check-in', { version: 1 }).expect(200);
      expectError(await book(scheduled()), 409, 'APPOINTMENT_OVERLAP');
    });

    it('frees the slot after a cancellation or a no-show', async () => {
      const first = await booked();
      await act(first.id, 'cancel', { version: 1, reason: 'Sick' }).expect(200);
      const second = await booked();
      clock.setTime(manila('09:05'));
      await act(second.id, 'no-show', { version: 1 }).expect(200);
      await booked();
    });

    it('lets exactly one of ten parallel bookings of a slot succeed', async () => {
      for (let round = 0; round < 3; round += 1) {
        const date = `2026-12-1${round}`;
        const body = scheduled({
          startsAt: manila('09:00', date),
          endsAt: manila('09:30', date),
        });
        const answers = await Promise.all(
          Array.from({ length: 10 }, () => book(body)),
        );
        expect(
          answers
            .map((res) => `${res.status} ${res.body.error?.code ?? ''}`.trim())
            .sort(),
        ).toEqual(['201', ...Array(9).fill('409 APPOINTMENT_OVERLAP')]);
      }
      expect(await appointmentCount()).toBe(3);
    });
  });

  describe('rescheduling', () => {
    it('changes times, practitioner, service and reason, and raises the version', async () => {
      const appointment = await booked();
      const res = await patch(appointment.id, {
        version: 1,
        startsAt: manila('10:00'),
        endsAt: manila('10:15'),
        practitionerMembershipId: doctor('a-doctor2@example.com'),
        serviceId: a.serviceId,
        reason: 'Results',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        version: 2,
        status: 'scheduled',
        startsAt: iso(manila('10:00')),
        endsAt: iso(manila('10:15')),
        reason: 'Results',
        service: { id: a.serviceId },
        practitioner: {
          membershipId: doctor('a-doctor2@example.com'),
        },
      });
      const [row] = await auditRows('appointment.rescheduled');
      expect(row!.changedFields).toEqual([
        'endsAt',
        'practitionerMembershipId',
        'reason',
        'serviceId',
        'startsAt',
      ]);
    });

    it('clears the service and the reason with null', async () => {
      const appointment = await booked(
        scheduled({ serviceId: a.serviceId, reason: 'x' }),
      );
      const res = await patch(appointment.id, {
        version: 1,
        serviceId: null,
        reason: null,
      }).expect(200);
      expect(res.body.data).toMatchObject({ service: null, reason: null });
    });

    it('may move onto time that overlaps only itself', async () => {
      const appointment = await booked();
      await patch(appointment.id, {
        version: 1,
        startsAt: manila('09:15'),
        endsAt: manila('09:45'),
      }).expect(200);
    });

    it('refuses to move onto a taken slot', async () => {
      await booked();
      const other = await bookedAt('10:00', '10:30');
      expectError(
        await patch(other.id, {
          version: 1,
          startsAt: manila('09:15'),
          endsAt: manila('09:45'),
        }),
        409,
        'APPOINTMENT_OVERLAP',
      );
      expect(
        await owner.appointment.findUniqueOrThrow({ where: { id: other.id } }),
      ).toMatchObject({ version: 1 });
    });

    it('refuses a stale version', async () => {
      const appointment = await booked();
      await patch(appointment.id, { version: 1, reason: 'a' }).expect(200);
      expectError(
        await patch(appointment.id, { version: 1, reason: 'b' }),
        409,
        'VERSION_CONFLICT',
      );
    });

    it('writes nothing for a patch that changes nothing, but still checks the version', async () => {
      const appointment = await booked();
      const res = await patch(appointment.id, {
        version: 1,
        startsAt: manila('09:00'),
        serviceId: null,
      }).expect(200);
      expect(res.body.data.version).toBe(1);
      expect(await auditRows('appointment.rescheduled')).toEqual([]);
      expectError(
        await patch(appointment.id, { version: 2 }),
        409,
        'VERSION_CONFLICT',
      );
    });

    it('requires a version', async () => {
      const appointment = await booked();
      const res = await patch(appointment.id, { reason: 'x' }).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toEqual(['version']);
    });

    it.each(['patientId', 'branchId', 'kind', 'status'])(
      'cannot change %s',
      async (field) => {
        const appointment = await booked();
        const res = await patch(appointment.id, {
          version: 1,
          [field]: 'x',
        }).expect(400);
        expect(fieldCodes(res.body)).toEqual({ [field]: ['UNKNOWN_FIELD'] });
      },
    );

    it.each(['startsAt', 'endsAt', 'practitionerMembershipId'])(
      'does not clear %s',
      async (field) => {
        const appointment = await booked();
        const res = await patch(appointment.id, {
          version: 1,
          [field]: null,
        }).expect(400);
        expect(Object.keys(fieldCodes(res.body))).toEqual([field]);
      },
    );

    it('applies the time rules to the new pair of times', async () => {
      const appointment = await booked();
      const res = await patch(appointment.id, {
        version: 1,
        endsAt: manila('08:00'),
      }).expect(400);
      expect(fieldCodes(res.body)).toEqual({ endsAt: ['INVALID_VALUE'] });
    });

    it('refuses an appointment that is no longer scheduled, and a walk-in', async () => {
      const appointment = await booked();
      await act(appointment.id, 'check-in', { version: 1 }).expect(200);
      expectError(
        await patch(appointment.id, { version: 2, reason: 'x' }),
        409,
        'CONFLICT',
      );
      const walkedIn = await booked(walkIn());
      expectError(
        await patch(walkedIn.id, { version: 1, reason: 'x' }),
        409,
        'CONFLICT',
      );
    });

    it('re-checks the practitioner and the patient', async () => {
      const appointment = await booked();
      await owner.practitionerProfile.updateMany({
        where: { membershipId: doctor() },
        data: { isActive: false },
      });
      expectError(
        await patch(appointment.id, { version: 1, reason: 'x' }),
        422,
        'NOT_A_PRACTITIONER',
      );
      await owner.practitionerProfile.updateMany({
        where: { membershipId: doctor() },
        data: { isActive: true },
      });
      await owner.patient.update({
        where: { id: a.patientId },
        data: { archivedAt: new Date(NOW), archiveReason: 'Moved' },
      });
      expectError(
        await patch(appointment.id, { version: 1, reason: 'x' }),
        409,
        'PATIENT_ARCHIVED',
      );
    });

    it('keeps a service that was deactivated since, but cannot choose an inactive one', async () => {
      const appointment = await booked(scheduled({ serviceId: a.serviceId }));
      await owner.service.update({
        where: { id: a.serviceId },
        data: { isActive: false },
      });
      await patch(appointment.id, {
        version: 1,
        serviceId: a.serviceId,
        reason: 'x',
      }).expect(200);
      const without = await bookedAt('10:00', '10:30');
      const res = await patch(without.id, {
        version: 1,
        serviceId: a.serviceId,
      }).expect(400);
      expect(fieldCodes(res.body)).toEqual({ serviceId: ['INVALID_VALUE'] });
    });

    it('answers 404 for another clinic’s practitioner or service', async () => {
      const appointment = await booked();
      for (const body of [
        { practitionerMembershipId: doctor('b-doctor@example.com', b) },
        { serviceId: b.serviceId },
      ]) {
        expectError(
          await patch(appointment.id, { version: 1, ...body }),
          404,
          'NOT_FOUND',
        );
      }
    });
  });

  describe('check-in, cancel and no-show', () => {
    it('a completed appointment (its consultation was signed) can no longer change', async () => {
      const appointment = await booked();
      // Only signing a consultation completes an appointment (plans/04-encounters §7.3).
      await owner.appointment.update({
        where: { id: appointment.id },
        data: { status: 'completed', checkedInAt: new Date(NOW) },
      });
      clock.setTime(manila('09:05'));
      for (const res of [
        await act(appointment.id, 'check-in', { version: 1 }),
        await act(appointment.id, 'cancel', { version: 1, reason: 'x' }),
        await act(appointment.id, 'no-show', { version: 1 }),
        await patch(appointment.id, { version: 1, reason: 'x' }),
      ]) {
        expectError(res, 409, 'CONFLICT');
      }
    });

    it('checks in on the day, recording when', async () => {
      const appointment = await booked();
      const res = await act(appointment.id, 'check-in', {
        version: 1,
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'checked_in',
        checkedInAt: NOW,
        version: 2,
      });
      const [row] = await auditRows('appointment.checked_in');
      expect(row!.changedFields).toEqual(['checkedInAt', 'status']);
    });

    it.each([
      ['the day before', '2026-12-06T23:00:00+08:00'],
      ['the day after', '2026-12-08T00:30:00+08:00'],
    ])('refuses check-in on %s in the branch zone', async (_label, now) => {
      const appointment = await booked();
      clock.setTime(now);
      expectError(
        await act(appointment.id, 'check-in', { version: 1 }),
        409,
        'CONFLICT',
      );
    });

    it('uses the branch’s own zone for the check-in day', async () => {
      await owner.branch.update({
        where: { id: a.branchId },
        data: { timezone: 'America/New_York' },
      });
      // 09:00 in Manila on the 7th is the evening of the 6th in New York.
      const appointment = await booked();
      // The 6th in New York, and still the 6th in Manila.
      clock.setTime('2026-12-06T08:00:00-05:00');
      await act(appointment.id, 'check-in', { version: 1 }).expect(200);
    });

    it('cancels a scheduled appointment with a reason', async () => {
      const appointment = await booked();
      const res = await act(appointment.id, 'cancel', {
        version: 1,
        reason: '  Doctor is away  ',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'cancelled',
        cancelReason: 'Doctor is away',
        cancelledAt: NOW,
        version: 2,
      });
      const [row] = await auditRows('appointment.cancelled');
      expect(row!.changedFields).toEqual([
        'cancelReason',
        'cancelledAt',
        'status',
      ]);
    });

    it('cancels a checked-in appointment and a walk-in, keeping the check-in time', async () => {
      const walkedIn = await booked(walkIn());
      const res = await act(walkedIn.id, 'cancel', {
        version: 1,
        reason: 'Left',
      }).expect(200);
      expect(res.body.data).toMatchObject({
        status: 'cancelled',
        checkedInAt: NOW,
      });
    });

    it.each([{}, { reason: '   ' }, { reason: 'r'.repeat(501) }])(
      'requires a usable cancel reason (%j)',
      async (extra) => {
        const appointment = await booked();
        const res = await act(appointment.id, 'cancel', {
          version: 1,
          ...extra,
        }).expect(400);
        expect(Object.keys(fieldCodes(res.body))).toEqual(['reason']);
      },
    );

    it('marks a no-show only once the start has passed', async () => {
      const appointment = await booked();
      clock.setTime(manila('08:59'));
      expectError(
        await act(appointment.id, 'no-show', { version: 1 }),
        409,
        'CONFLICT',
      );
      clock.setTime(manila('09:00'));
      const res = await act(appointment.id, 'no-show', { version: 1 }).expect(
        200,
      );
      expect(res.body.data).toMatchObject({ status: 'no_show', version: 2 });
      const [row] = await auditRows('appointment.no_show');
      expect(row!.changedFields).toEqual(['status']);
    });

    it.each(['cancelled', 'no_show', 'completed'] as const)(
      'refuses every transition from %s',
      async (status) => {
        const appointment = await booked();
        await owner.appointment.update({
          where: { id: appointment.id },
          data:
            status === 'cancelled'
              ? { status, cancelledAt: new Date(NOW), cancelReason: 'x' }
              : { status },
        });
        clock.setTime(manila('09:05'));
        for (const [action, body] of [
          ['check-in', { version: 1 }],
          ['cancel', { version: 1, reason: 'x' }],
          ['no-show', { version: 1 }],
        ] as const) {
          expectError(await act(appointment.id, action, body), 409, 'CONFLICT');
        }
      },
    );

    it.each([
      ['check-in', {}],
      ['cancel', { reason: 'x' }],
      ['no-show', {}],
    ] as const)(
      '%s requires the current version, checked before the state',
      async (action, body) => {
        const appointment = await booked();
        clock.setTime(manila('09:05'));
        expectError(
          await act(appointment.id, action, { ...body, version: 2 }),
          409,
          'VERSION_CONFLICT',
        );
        const res = await act(appointment.id, action, body).expect(400);
        expect(Object.keys(fieldCodes(res.body))).toEqual(['version']);
      },
    );

    it('lets only one of two parallel check-ins change the appointment', async () => {
      const appointment = await booked();
      const answers = await Promise.all([
        act(appointment.id, 'check-in', { version: 1 }),
        act(appointment.id, 'check-in', { version: 1 }),
      ]);
      expect(answers.map((res) => res.status).sort((x, y) => x - y)).toEqual([
        200, 409,
      ]);
      expect(await auditRows('appointment.checked_in')).toHaveLength(1);
    });
  });

  describe('day and range lists', () => {
    const ids = (body: { data: { id: string }[] }) =>
      body.data.map((row) => row.id);

    it('puts a late-evening Manila appointment on the Manila date, not the UTC one', async () => {
      const late = await bookedAt('23:00', '23:30', {}, '2026-12-08');
      const early = await bookedAt('00:30', '01:00', {}, '2026-12-09');
      expect(
        ids((await list({ date: '2026-12-08' }).expect(200)).body),
      ).toEqual([late.id]);
      expect(
        ids((await list({ date: '2026-12-09' }).expect(200)).body),
      ).toEqual([early.id]);
    });

    it('uses the branch’s own zone', async () => {
      await owner.branch.update({
        where: { id: a.branchId },
        data: { timezone: 'America/New_York' },
      });
      const appointment = await booked();
      expect(
        ids((await list({ date: '2026-12-06' }).expect(200)).body),
      ).toEqual([appointment.id]);
      expect((await list({ date: TODAY }).expect(200)).body.data).toEqual([]);
    });

    it('shows today by default, ordered by start time, walk-ins among the booked', async () => {
      const later = await bookedAt('10:00', '10:30');
      const tomorrow = await bookedAt('09:00', '09:30', {}, '2026-12-08');
      const sooner = await bookedAt('08:30', '09:00');
      clock.setTime(manila('09:15'));
      const walkedIn = await booked(walkIn());
      const res = await list().expect(200);
      expect(ids(res.body)).toEqual([sooner.id, walkedIn.id, later.id]);
      expect(ids(res.body)).not.toContain(tomorrow.id);
      expect(res.body.meta).toEqual({
        page: 1,
        pageSize: 20,
        totalItems: 3,
        totalPages: 1,
      });
    });

    it('lists a range of whole days, inclusive', async () => {
      const first = await bookedAt('09:00', '09:30');
      const last = await bookedAt('09:00', '09:30', {}, '2026-12-13');
      await bookedAt('09:00', '09:30', {}, '2026-12-14');
      const res = await list({ from: TODAY, to: '2026-12-13' }).expect(200);
      expect(ids(res.body)).toEqual([first.id, last.id]);
    });

    it('lists only the asked branch', async () => {
      await booked();
      const annex = await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Annex' },
      });
      const res = await list({ branchId: annex.id }).expect(200);
      expect(res.body.data).toEqual([]);
    });

    it('filters by practitioner and by a list of statuses', async () => {
      const mine = await booked();
      const theirs = await booked(
        scheduled({
          practitionerMembershipId: doctor('a-doctor2@example.com'),
        }),
      );
      const cancelled = await bookedAt('10:00', '10:30');
      await act(cancelled.id, 'cancel', { version: 1, reason: 'x' }).expect(
        200,
      );
      const checkedIn = await booked(walkIn());
      expect(
        ids(
          (
            await list({
              practitionerMembershipId: doctor('a-doctor2@example.com'),
            }).expect(200)
          ).body,
        ),
      ).toEqual([theirs.id]);
      expect(
        ids(
          (await list({ status: 'cancelled,checked_in' }).expect(200)).body,
        ).sort(),
      ).toEqual([cancelled.id, checkedIn.id].sort());
      expect(
        ids((await list({ status: 'scheduled' }).expect(200)).body).sort(),
      ).toEqual([mine.id, theirs.id].sort());
    });

    it('paginates', async () => {
      await bookedAt('09:00', '09:30');
      const second = await bookedAt('09:30', '10:00');
      const res = await list({ page: 2, pageSize: 1 }).expect(200);
      expect(ids(res.body)).toEqual([second.id]);
      expect(res.body.meta).toEqual({
        page: 2,
        pageSize: 1,
        totalItems: 2,
        totalPages: 2,
      });
    });

    it.each([
      ['no branch', { branchId: undefined }, 'branchId'],
      ['a bad date', { date: '2026-02-30' }, 'date'],
      ['a bad from', { from: 'yesterday', to: TODAY }, 'from'],
      ['a 32-day range', { from: '2026-12-01', to: '2027-01-01' }, 'to'],
      ['a range backwards', { from: TODAY, to: '2026-12-01' }, 'to'],
      ['a date and a range', { date: TODAY, from: TODAY, to: TODAY }, 'date'],
      ['half a range', { from: TODAY }, 'to'],
      ['an unknown status', { status: 'scheduled,lost' }, 'status'],
      ['a page size of 101', { pageSize: 101 }, 'pageSize'],
      ['an unknown filter', { patientId: MISSING }, 'patientId'],
    ])('refuses %s', async (_label, query, field) => {
      const res = await list(query).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toContain(field);
    });

    it('answers 404 for an unknown or another clinic’s branch', async () => {
      for (const branchId of [MISSING, b.branchId]) {
        expectError(await list({ branchId }), 404, 'NOT_FOUND');
      }
    });

    it('reads one appointment in any status', async () => {
      const appointment = await booked();
      await act(appointment.id, 'cancel', { version: 1, reason: 'x' }).expect(
        200,
      );
      const res = await get(`/appointments/${appointment.id}`).expect(200);
      expect(res.body.data).toMatchObject({
        id: appointment.id,
        status: 'cancelled',
      });
    });
  });

  describe('a patient’s appointments', () => {
    it('lists every branch, newest first, also for an archived patient', async () => {
      const annex = await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Annex' },
      });
      const first = await booked();
      const second = await bookedAt(
        '09:00',
        '09:30',
        { branchId: annex.id },
        '2026-12-09',
      );
      await bookedAt('10:00', '10:30', { patientId: a.secondPatientId });
      await owner.patient.update({
        where: { id: a.patientId },
        data: { archivedAt: new Date(NOW), archiveReason: 'Moved' },
      });
      const res = await get(`/patients/${a.patientId}/appointments`).expect(
        200,
      );
      expect(res.body.data.map((row: { id: string }) => row.id)).toEqual([
        second.id,
        first.id,
      ]);
      expect(res.body.meta.totalItems).toBe(2);
    });

    it('filters by status and paginates', async () => {
      const first = await booked();
      await act(first.id, 'cancel', { version: 1, reason: 'x' }).expect(200);
      await booked();
      const res = await get(`/patients/${a.patientId}/appointments`, {
        status: 'cancelled',
        pageSize: 1,
      }).expect(200);
      expect(res.body.data.map((row: { id: string }) => row.id)).toEqual([
        first.id,
      ]);
      expect(res.body.meta.totalItems).toBe(1);
    });

    it('answers 404 for an unknown or another clinic’s patient', async () => {
      for (const patientId of [MISSING, b.patientId]) {
        expectError(
          await get(`/patients/${patientId}/appointments`),
          404,
          'NOT_FOUND',
        );
      }
    });
  });

  describe('idempotent booking', () => {
    const withKey = (key: string, body: object) =>
      book(body).set('Idempotency-Key', key);

    it('books once for a repeated key and answers the same', async () => {
      const first = await withKey('key-1', scheduled()).expect(201);
      const again = await withKey('key-1', scheduled()).expect(201);
      expect(again.body).toEqual(first.body);
      expect(await appointmentCount()).toBe(1);
    });

    it('refuses the same key with another body', async () => {
      await withKey('key-1', scheduled()).expect(201);
      expectError(
        await withKey('key-1', scheduled({ reason: 'other' })),
        422,
        'IDEMPOTENCY_KEY_REUSED',
      );
    });

    it('does not remember an overlap, so the corrected request goes through', async () => {
      await booked();
      expectError(
        await withKey('key-2', scheduled()),
        409,
        'APPOINTMENT_OVERLAP',
      );
      await withKey(
        'key-2',
        scheduled({ startsAt: manila('11:00'), endsAt: manila('11:30') }),
      ).expect(201);
    });
  });

  describe('audit, logs and caching', () => {
    it('records a booking with the field names the caller sent, never values', async () => {
      const appointment = await booked(
        scheduled({ reason: 'REASON-MARKER-secret' }),
      );
      const rows = await auditRows('appointment.booked');
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({
        entityType: 'appointment',
        entityId: appointment.id,
        tenantId: a.tenantId,
        actorMembershipId: a.members['a-recep@example.com']!.membershipId,
        changedFields: [
          'branchId',
          'endsAt',
          'kind',
          'patientId',
          'practitionerMembershipId',
          'reason',
          'startsAt',
        ],
      });
      expect(JSON.stringify(rows[0], (_, v) => String(v))).not.toMatch(
        /MARKER/,
      );
    });

    it('keeps reasons and patient names out of the logs', async () => {
      const capture = captureOutput();
      try {
        const appointment = await booked(
          scheduled({ reason: 'REASON-MARKER-visit' }),
        );
        await book(scheduled({ reason: 'REASON-MARKER-overlap' })).expect(409);
        await book(
          scheduled({ reason: 'REASON-MARKER-invalid', endsAt: 'x' }),
        ).expect(400);
        await act(appointment.id, 'cancel', {
          version: 1,
          reason: 'CANCEL-MARKER-text',
        }).expect(200);
        await list().expect(200);
      } finally {
        capture.restore();
      }
      expect(capture.text()).toContain('request completed');
      expect(capture.text()).not.toMatch(
        /REASON-MARKER|CANCEL-MARKER|PatientMarker/,
      );
    });

    it('never lets a response be cached', async () => {
      const appointment = await booked();
      for (const res of [
        await list(),
        await get(`/appointments/${appointment.id}`),
        await get(`/patients/${a.patientId}/appointments`),
        await book(walkIn()),
      ]) {
        expect(res.headers['cache-control']).toBe('no-store');
      }
    });
  });

  describe('isolation and permissions', () => {
    it('hides every appointment of another clinic and changes nothing there', async () => {
      const foreign = await booked(scheduled({}, b), asOwnerB());
      clock.setTime(manila('09:05'));
      const before = await owner.appointment.findUniqueOrThrow({
        where: { id: foreign.id },
      });
      for (const res of [
        await get(`/appointments/${foreign.id}`),
        await patch(foreign.id, { version: 1, reason: 'x' }),
        await act(foreign.id, 'check-in', { version: 1 }),
        await act(foreign.id, 'cancel', { version: 1, reason: 'x' }),
        await act(foreign.id, 'no-show', { version: 1 }),
      ]) {
        expectError(res, 404, 'NOT_FOUND');
      }
      expect(
        await owner.appointment.findUniqueOrThrow({
          where: { id: foreign.id },
        }),
      ).toEqual(before);
      const listed = await list().expect(200);
      expect(listed.body.data).toEqual([]);
      expect(listed.body.meta.totalItems).toBe(0);
    });

    it('shows a member of two clinics only the active one', async () => {
      const inA = await booked();
      const inB = await booked(scheduled({}, b), asOwnerB());
      const sharedInB = as(b, 'm@example.com');
      expectError(
        await get(`/appointments/${inA.id}`, {}, sharedInB),
        404,
        'NOT_FOUND',
      );
      await get(`/appointments/${inB.id}`, {}, sharedInB).expect(200);
    });

    it.each([
      'a-owner@example.com',
      'a-admin@example.com',
      'a-doctor@example.com',
      'a-nurse@example.com',
      'a-recep@example.com',
    ])('%s can book, read and cancel', async (email) => {
      const token = as(a, email);
      const appointment = await booked(
        scheduled({
          startsAt: new Date(Date.parse(NOW) + HOUR).toISOString(),
          endsAt: new Date(Date.parse(NOW) + 2 * HOUR).toISOString(),
        }),
        token,
      );
      await list({}, token).expect(200);
      await act(
        appointment.id,
        'cancel',
        { version: 1, reason: 'x' },
        token,
      ).expect(200);
    });
  });
});
