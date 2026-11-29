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
const FULL_NAMES = {
  'a-doctor@example.com': 'Ana Doctor',
  'a-nurse@example.com': 'Ben Nurse',
  'a-owner@example.com': 'Cara Owner',
  'a-recep@example.com': 'Dina Reception',
  'b-doctor@example.com': 'Elmo Doctor',
  'b-owner@example.com': 'Fe Owner',
};
/** 2026-12-07 is a Monday. */
const MONDAY = '2026-12-07';

/** Practitioner profiles, schedules, availability, the staff directory (plans/04 §6.2, §12.4). */
describe('practitioners and directory (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let a: SeededClinic;
  let b: SeededClinic;
  let sharedUserId: string;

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
    sharedUserId = (
      await owner.user.create({
        data: {
          email: 'm@example.com',
          fullName: 'Maya Multi',
          status: 'active',
        },
      })
    ).id;
    a = await seedClinic(owner, 'clinic-a', [
      { email: 'a-owner@example.com', roles: ['owner'] },
      { email: 'a-doctor@example.com', roles: ['doctor'] },
      { email: 'a-nurse@example.com', roles: ['nurse'] },
      { email: 'a-recep@example.com', roles: ['receptionist'] },
      {
        email: 'a-gone@example.com',
        roles: ['doctor'],
        membershipStatus: 'suspended',
      },
      { email: 'm@example.com', roles: ['doctor'], userId: sharedUserId },
    ]);
    b = await seedClinic(owner, 'clinic-b', [
      { email: 'b-owner@example.com', roles: ['owner'] },
      { email: 'b-doctor@example.com', roles: ['doctor'] },
      { email: 'm@example.com', roles: ['receptionist'], userId: sharedUserId },
    ]);
    // Capitalised names, so their order does not depend on the database collation.
    for (const [email, fullName] of Object.entries(FULL_NAMES)) {
      await owner.user.update({ where: { email }, data: { fullName } });
    }
  });

  const http = () => request(app.getHttpServer());
  const member = (clinic: SeededClinic, email: string) =>
    clinic.members[email]!;
  const as = (clinic: SeededClinic, email: string) =>
    bearer(member(clinic, email).userId, clinic.tenantId);
  const asOwnerA = () => as(a, 'a-owner@example.com');
  const asRecepA = () => as(a, 'a-recep@example.com');
  const asOwnerB = () => as(b, 'b-owner@example.com');
  const get = (token: string, path: string, query: object = {}) =>
    http().get(`${API}${path}`).query(query).set('Authorization', token);
  const send = (
    method: 'post' | 'patch' | 'put',
    token: string,
    path: string,
    body: object,
  ) => http()[method](`${API}${path}`).set('Authorization', token).send(body);

  const profileBody = (clinic: SeededClinic, email: string) => ({
    membershipId: member(clinic, email).membershipId,
    displayName: 'Dra. Ana Cruz, MD',
  });
  const createProfile = async (
    clinic: SeededClinic = a,
    email = 'a-doctor@example.com',
    token = asOwnerA(),
    extra: object = {},
  ): Promise<{ id: string }> =>
    (
      await send('post', token, '/practitioners', {
        ...profileBody(clinic, email),
        ...extra,
      }).expect(201)
    ).body.data;
  const setSchedule = (token: string, profileId: string, blocks: object[]) =>
    send('put', token, `/practitioners/${profileId}/schedule`, { blocks });
  const mondayMorning = () => ({
    branchId: a.branchId,
    weekday: 1,
    startsAt: '09:00',
    endsAt: '12:00',
  });
  const availability = (
    token: string,
    profileId: string,
    branchId: string,
    date = MONDAY,
  ) =>
    get(token, `/practitioners/${profileId}/availability`, { branchId, date });
  const fieldCodes = (body: {
    error: { details?: { field: string; code: string }[] };
  }) => {
    const out: Record<string, string[]> = {};
    for (const detail of body.error.details ?? [])
      (out[detail.field] ??= []).push(detail.code);
    return out;
  };
  const PROFILE_KEYS = [
    'displayName',
    'id',
    'isActive',
    'membershipId',
    'prcLicenseNumber',
    'ptrNumber',
    'schedule',
    'specialization',
  ];

  describe('creating a profile', () => {
    it('creates an active profile with an empty schedule and only the documented fields', async () => {
      const res = await send('post', asOwnerA(), '/practitioners', {
        ...profileBody(a, 'a-doctor@example.com'),
        specialization: 'Pediatrics',
        prcLicenseNumber: '0123456',
        ptrNumber: 'PTR-1',
      }).expect(201);
      expect(Object.keys(res.body.data).sort()).toEqual(PROFILE_KEYS);
      expect(res.body.data).toMatchObject({
        membershipId: member(a, 'a-doctor@example.com').membershipId,
        displayName: 'Dra. Ana Cruz, MD',
        specialization: 'Pediatrics',
        prcLicenseNumber: '0123456',
        ptrNumber: 'PTR-1',
        isActive: true,
        schedule: [],
      });
    });

    it('trims text and stores blank optional text as null', async () => {
      const res = await send('post', asOwnerA(), '/practitioners', {
        ...profileBody(a, 'a-doctor@example.com'),
        displayName: '  Dr. Cruz  ',
        specialization: '   ',
      }).expect(201);
      expect(res.body.data).toMatchObject({
        displayName: 'Dr. Cruz',
        specialization: null,
      });
    });

    it('is audited with field names only', async () => {
      const created = await createProfile();
      const entries = await owner.auditLog.findMany({
        where: { action: 'practitioner_profile.created' },
      });
      expect(entries).toHaveLength(1);
      expect(entries[0]).toMatchObject({
        entityType: 'practitioner_profile',
        entityId: created.id,
        tenantId: a.tenantId,
      });
      expect(entries[0]!.changedFields).toEqual([
        'displayName',
        'membershipId',
      ]);
      expect(JSON.stringify(entries)).not.toContain('Ana Cruz');
    });

    it('a member has at most one profile: 409 CONFLICT_UNIQUE', async () => {
      await createProfile();
      const res = await send(
        'post',
        asOwnerA(),
        '/practitioners',
        profileBody(a, 'a-doctor@example.com'),
      ).expect(409);
      expect(res.body.error.code).toBe('CONFLICT_UNIQUE');
    });

    it('a member who is not active cannot get one: 409 CONFLICT', async () => {
      const res = await send(
        'post',
        asOwnerA(),
        '/practitioners',
        profileBody(a, 'a-gone@example.com'),
      ).expect(409);
      expect(res.body.error.code).toBe('CONFLICT');
    });

    it('another clinic’s member, or an unknown one, is 404 and creates nothing', async () => {
      for (const membershipId of [
        member(b, 'b-doctor@example.com').membershipId,
        MISSING,
      ]) {
        const res = await send('post', asOwnerA(), '/practitioners', {
          membershipId,
          displayName: 'X',
        }).expect(404);
        expect(res.body.error.code).toBe('NOT_FOUND');
      }
      expect(await owner.practitionerProfile.count()).toBe(0);
    });

    it.each([
      ['no membershipId', { membershipId: undefined }, 'membershipId'],
      ['a malformed membershipId', { membershipId: 'x' }, 'membershipId'],
      ['a blank display name', { displayName: '  ' }, 'displayName'],
      ['a long display name', { displayName: 'x'.repeat(161) }, 'displayName'],
      [
        'a long licence number',
        { prcLicenseNumber: 'x'.repeat(41) },
        'prcLicenseNumber',
      ],
      ['isActive on create', { isActive: false }, 'isActive'],
      ['a tenant id', { tenantId: MISSING }, 'tenantId'],
    ])('refuses %s', async (_label, override, field) => {
      const res = await send('post', asOwnerA(), '/practitioners', {
        ...profileBody(a, 'a-doctor@example.com'),
        ...override,
      }).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toContain(field);
    });

    it('only practitioners.manage may create (not the doctor or reception)', async () => {
      for (const token of [as(a, 'a-doctor@example.com'), asRecepA()]) {
        await send(
          'post',
          token,
          '/practitioners',
          profileBody(a, 'a-doctor@example.com'),
        ).expect(403);
      }
    });
  });

  describe('reading and editing a profile', () => {
    it('every clinic role can read it', async () => {
      const profile = await createProfile();
      for (const token of [asRecepA(), as(a, 'a-nurse@example.com')]) {
        const res = await get(token, `/practitioners/${profile.id}`).expect(
          200,
        );
        expect(Object.keys(res.body.data).sort()).toEqual(PROFILE_KEYS);
      }
    });

    it('edits, clears optional fields with null, and deactivates', async () => {
      const profile = await createProfile(
        a,
        'a-doctor@example.com',
        asOwnerA(),
        {
          specialization: 'Pediatrics',
        },
      );
      const res = await send(
        'patch',
        asOwnerA(),
        `/practitioners/${profile.id}`,
        {
          displayName: 'Dr. New',
          specialization: null,
          isActive: false,
        },
      ).expect(200);
      expect(res.body.data).toMatchObject({
        displayName: 'Dr. New',
        specialization: null,
        isActive: false,
      });
      const entry = await owner.auditLog.findFirstOrThrow({
        where: { action: 'practitioner_profile.updated' },
      });
      expect(entry.changedFields).toEqual([
        'displayName',
        'isActive',
        'specialization',
      ]);
    });

    it('a patch that changes nothing writes no audit entry', async () => {
      const profile = await createProfile();
      await send('patch', asOwnerA(), `/practitioners/${profile.id}`, {
        displayName: 'Dra. Ana Cruz, MD',
      }).expect(200);
      expect(
        await owner.auditLog.count({
          where: { action: 'practitioner_profile.updated' },
        }),
      ).toBe(0);
    });

    it.each([
      ['a null display name', { displayName: null }],
      ['a blank display name', { displayName: ' ' }],
      ['a null isActive', { isActive: null }],
      ['a membership change', { membershipId: MISSING }],
    ])('refuses %s', async (_label, body) => {
      const profile = await createProfile();
      await send(
        'patch',
        asOwnerA(),
        `/practitioners/${profile.id}`,
        body,
      ).expect(400);
    });

    it('an unknown id is 404', async () => {
      await get(asOwnerA(), `/practitioners/${MISSING}`).expect(404);
    });
  });

  describe('weekly schedule', () => {
    it('replaces the whole week and returns it by weekday and time', async () => {
      const profile = await createProfile();
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      const res = await setSchedule(asOwnerA(), profile.id, [
        {
          branchId: a.branchId,
          weekday: 5,
          startsAt: '13:00',
          endsAt: '24:00',
        },
        {
          branchId: a.branchId,
          weekday: 2,
          startsAt: '09:00',
          endsAt: '12:00',
        },
      ]).expect(200);
      expect(res.body.data.schedule).toEqual([
        {
          branchId: a.branchId,
          weekday: 2,
          startsAt: '09:00',
          endsAt: '12:00',
        },
        {
          branchId: a.branchId,
          weekday: 5,
          startsAt: '13:00',
          endsAt: '24:00',
        },
      ]);
      expect(await owner.practitionerSchedule.count()).toBe(2);
      expect(
        await owner.auditLog.count({
          where: { action: 'practitioner_schedule.replaced' },
        }),
      ).toBe(2);
    });

    it('an empty list clears the week', async () => {
      const profile = await createProfile();
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      const res = await setSchedule(asOwnerA(), profile.id, []).expect(200);
      expect(res.body.data.schedule).toEqual([]);
    });

    it('refuses overlapping blocks (also across branches) and keeps the old week', async () => {
      const profile = await createProfile();
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      const annex = await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Annex' },
      });
      const res = await setSchedule(asOwnerA(), profile.id, [
        mondayMorning(),
        { branchId: annex.id, weekday: 1, startsAt: '11:00', endsAt: '14:00' },
      ]).expect(400);
      expect(fieldCodes(res.body)['blocks[1].startsAt']).toEqual([
        'INVALID_VALUE',
      ]);
      expect(await owner.practitionerSchedule.count()).toBe(1);
    });

    it.each([
      [
        'ends before it starts',
        { startsAt: '12:00', endsAt: '09:00' },
        'blocks[0].endsAt',
      ],
      ['an impossible start', { startsAt: '24:00' }, 'blocks[0].startsAt'],
      ['an impossible end', { endsAt: '24:30' }, 'blocks[0].endsAt'],
      [
        'a time without leading zero',
        { startsAt: '9:00' },
        'blocks[0].startsAt',
      ],
      ['weekday 0', { weekday: 0 }, 'blocks[0].weekday'],
      ['weekday 8', { weekday: 8 }, 'blocks[0].weekday'],
      ['no branch', { branchId: undefined }, 'blocks[0].branchId'],
      ['an unknown field', { room: '1' }, 'blocks[0].room'],
    ])('refuses a block with %s', async (_label, override, field) => {
      const profile = await createProfile();
      const res = await setSchedule(asOwnerA(), profile.id, [
        { ...mondayMorning(), ...override },
      ]).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toContain(field);
    });

    it('refuses a body without blocks and more than 50 blocks', async () => {
      const profile = await createProfile();
      await send(
        'put',
        asOwnerA(),
        `/practitioners/${profile.id}/schedule`,
        {},
      ).expect(400);
      await setSchedule(
        asOwnerA(),
        profile.id,
        Array.from({ length: 51 }, mondayMorning),
      ).expect(400);
    });

    it('another clinic’s branch is 404 and nothing changes', async () => {
      const profile = await createProfile();
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      await setSchedule(asOwnerA(), profile.id, [
        { ...mondayMorning(), branchId: b.branchId },
      ]).expect(404);
      expect(await owner.practitionerSchedule.count()).toBe(1);
    });

    it('an inactive branch is refused', async () => {
      const profile = await createProfile();
      const closed = await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Closed', isActive: false },
      });
      const res = await setSchedule(asOwnerA(), profile.id, [
        { ...mondayMorning(), branchId: closed.id },
      ]).expect(400);
      expect(fieldCodes(res.body)['blocks[0].branchId']).toEqual([
        'INVALID_VALUE',
      ]);
    });

    it('two replacements at once leave exactly one of them, never a mix', async () => {
      const profile = await createProfile();
      const weekOf = (weekday: number) =>
        [8, 10, 12, 14].map((hour) => ({
          branchId: a.branchId,
          weekday,
          startsAt: `${String(hour).padStart(2, '0')}:00`,
          endsAt: `${String(hour + 1).padStart(2, '0')}:00`,
        }));
      for (let attempt = 0; attempt < 5; attempt++) {
        const results = await Promise.all([
          setSchedule(asOwnerA(), profile.id, weekOf(1)),
          setSchedule(asOwnerA(), profile.id, weekOf(2)),
        ]);
        expect(results.map((res) => res.status)).toEqual([200, 200]);
        const rows = await owner.practitionerSchedule.findMany();
        expect(rows).toHaveLength(4);
        expect(new Set(rows.map((row) => row.weekday)).size).toBe(1);
      }
    });
  });

  describe('availability (informational, D5)', () => {
    it('subtracts the appointments that hold a slot, at any branch (plans/04-appointments §5.4)', async () => {
      const profile = await createProfile();
      const colleague = await createProfile(a, 'm@example.com');
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      const annex = await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Annex' },
      });
      const patient = await owner.patient.create({
        data: {
          tenantId: a.tenantId,
          patientNumber: 'P-000001',
          firstName: 'A',
          lastName: 'B',
          createdByMembershipId: member(a, 'a-owner@example.com').membershipId,
          updatedByMembershipId: member(a, 'a-owner@example.com').membershipId,
        },
      });
      // Times are Manila wall clock on the Monday.
      const book = (
        from: string,
        to: string,
        extra: {
          email?: string;
          branchId?: string;
          kind?: 'scheduled' | 'walk_in';
          status?: 'checked_in' | 'cancelled' | 'no_show' | 'completed';
        } = {},
      ) => {
        const membershipId = member(
          a,
          extra.email ?? 'a-doctor@example.com',
        ).membershipId;
        const status = extra.status;
        return owner.appointment.create({
          data: {
            tenantId: a.tenantId,
            branchId: extra.branchId ?? a.branchId,
            patientId: patient.id,
            practitionerMembershipId: membershipId,
            kind: extra.kind ?? 'scheduled',
            status: status ?? 'scheduled',
            startsAt: new Date(`${MONDAY}T${from}:00+08:00`),
            endsAt: new Date(`${MONDAY}T${to}:00+08:00`),
            ...(status === 'checked_in' && { checkedInAt: new Date() }),
            ...(status === 'cancelled' && {
              cancelledAt: new Date(),
              cancelReason: 'x',
            }),
            createdByMembershipId: membershipId,
            updatedByMembershipId: membershipId,
          },
        });
      };
      await book('09:30', '10:00');
      await book('10:00', '10:30', { status: 'checked_in' });
      await book('11:00', '11:15', { branchId: annex.id });
      // None of these takes free time away.
      await book('09:00', '09:15', { status: 'cancelled' });
      await book('09:00', '09:15', { status: 'no_show' });
      await book('09:00', '09:15', { status: 'completed' });
      await book('09:00', '09:15', { kind: 'walk_in', status: 'checked_in' });
      await book('09:00', '09:15', { email: 'm@example.com' });
      expect(colleague.id).toBeDefined();

      const res = await availability(asRecepA(), profile.id, a.branchId).expect(
        200,
      );
      const at = (clockTime: string) =>
        new Date(`${MONDAY}T${clockTime}:00+08:00`).toISOString();
      expect(res.body.data.intervals).toEqual([
        { startsAt: at('09:00'), endsAt: at('09:30') },
        { startsAt: at('10:30'), endsAt: at('11:00') },
        { startsAt: at('11:15'), endsAt: at('12:00') },
      ]);
    });

    it('is the schedule of that date at that branch, as instants in the branch zone', async () => {
      const profile = await createProfile();
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      const res = await availability(asRecepA(), profile.id, a.branchId).expect(
        200,
      );
      expect(res.body.data).toEqual({
        date: MONDAY,
        timeZone: 'Asia/Manila',
        intervals: [
          {
            startsAt: '2026-12-07T01:00:00.000Z',
            endsAt: '2026-12-07T04:00:00.000Z',
          },
        ],
      });
      expect(
        (
          await availability(
            asRecepA(),
            profile.id,
            a.branchId,
            '2026-12-08',
          ).expect(200)
        ).body.data.intervals,
      ).toEqual([]);
    });

    it('uses the branch’s own time zone over the clinic’s, and ignores other branches', async () => {
      const profile = await createProfile();
      const dubai = await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Dubai', timezone: 'Asia/Dubai' },
      });
      await setSchedule(asOwnerA(), profile.id, [
        { ...mondayMorning(), branchId: dubai.id },
        {
          branchId: a.branchId,
          weekday: 1,
          startsAt: '13:00',
          endsAt: '14:00',
        },
      ]).expect(200);
      const res = await availability(asOwnerA(), profile.id, dubai.id).expect(
        200,
      );
      expect(res.body.data.timeZone).toBe('Asia/Dubai');
      expect(res.body.data.intervals).toEqual([
        {
          startsAt: '2026-12-07T05:00:00.000Z',
          endsAt: '2026-12-07T08:00:00.000Z',
        },
      ]);
    });

    it('is empty for an inactive profile and for a member who is no longer active', async () => {
      const profile = await createProfile();
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      await send('patch', asOwnerA(), `/practitioners/${profile.id}`, {
        isActive: false,
      }).expect(200);
      expect(
        (await availability(asOwnerA(), profile.id, a.branchId).expect(200))
          .body.data.intervals,
      ).toEqual([]);
      await send('patch', asOwnerA(), `/practitioners/${profile.id}`, {
        isActive: true,
      }).expect(200);
      await owner.tenantMembership.update({
        where: { id: member(a, 'a-doctor@example.com').membershipId },
        data: { status: 'suspended' },
      });
      expect(
        (await availability(asOwnerA(), profile.id, a.branchId).expect(200))
          .body.data.intervals,
      ).toEqual([]);
    });

    it.each([
      ['no date', { branchId: MISSING }, 'date'],
      ['no branch', { date: MONDAY }, 'branchId'],
      ['an impossible date', { branchId: MISSING, date: '2026-02-30' }, 'date'],
      ['a malformed date', { branchId: MISSING, date: 'tomorrow' }, 'date'],
    ])('refuses %s', async (_label, query, field) => {
      const profile = await createProfile();
      const res = await get(
        asOwnerA(),
        `/practitioners/${profile.id}/availability`,
        query,
      ).expect(400);
      expect(Object.keys(fieldCodes(res.body))).toContain(field);
    });

    it('an unknown profile or branch is 404', async () => {
      const profile = await createProfile();
      await availability(asOwnerA(), MISSING, a.branchId).expect(404);
      await availability(asOwnerA(), profile.id, MISSING).expect(404);
    });
  });

  describe('staff directory', () => {
    const namesOf = (body: { data: { fullName: string }[] }) =>
      body.data.map((entry) => entry.fullName);

    it('lists active staff by name, without e-mail addresses, never cached', async () => {
      const profile = await createProfile(
        a,
        'a-doctor@example.com',
        asOwnerA(),
        {
          specialization: 'Pediatrics',
        },
      );
      const res = await get(asRecepA(), '/directory').expect(200);
      expect(namesOf(res.body)).toEqual([
        'Ana Doctor',
        'Ben Nurse',
        'Cara Owner',
        'Dina Reception',
        'Maya Multi',
      ]);
      expect(res.body.meta).toEqual({
        page: 1,
        pageSize: 20,
        totalItems: 5,
        totalPages: 1,
      });
      const doctor = res.body.data[0];
      expect(Object.keys(doctor).sort()).toEqual([
        'fullName',
        'jobTitle',
        'membershipId',
        'practitioner',
        'roles',
      ]);
      expect(doctor.roles).toEqual([{ key: 'doctor', name: 'Doctor' }]);
      expect(doctor.practitioner).toEqual({
        profileId: profile.id,
        displayName: 'Dra. Ana Cruz, MD',
        specialization: 'Pediatrics',
        isActive: true,
      });
      expect(res.body.data[1].practitioner).toBeNull();
      expect(res.headers['cache-control']).toBe('no-store');
    });

    it('never carries an e-mail field or another clinic’s staff', async () => {
      const res = await get(asOwnerB(), '/directory').expect(200);
      expect(namesOf(res.body)).toEqual([
        'Elmo Doctor',
        'Fe Owner',
        'Maya Multi',
      ]);
      for (const entry of res.body.data) {
        expect(entry).not.toHaveProperty('email');
        expect(entry).not.toHaveProperty('userId');
      }
    });

    it('leaves out a deactivated account even if its membership is active', async () => {
      await owner.user.update({
        where: { id: member(a, 'a-nurse@example.com').userId },
        data: { status: 'deactivated' },
      });
      const res = await get(asOwnerA(), '/directory').expect(200);
      expect(namesOf(res.body)).not.toContain('Ben Nurse');
    });

    it('practitionersOnly lists active profiles only; an inactive one stays visible otherwise', async () => {
      const first = await createProfile();
      await createProfile(a, 'm@example.com');
      await send('patch', asOwnerA(), `/practitioners/${first.id}`, {
        isActive: false,
      }).expect(200);
      const only = await get(asOwnerA(), '/directory', {
        practitionersOnly: 'true',
      }).expect(200);
      expect(namesOf(only.body)).toEqual(['Maya Multi']);
      expect(only.body.meta.totalItems).toBe(1);
      const everyone = await get(asOwnerA(), '/directory').expect(200);
      expect(everyone.body.data[0].practitioner).toMatchObject({
        isActive: false,
      });
    });

    it('branchId lists the practitioners scheduled at that branch', async () => {
      const profile = await createProfile();
      await createProfile(a, 'm@example.com');
      await setSchedule(asOwnerA(), profile.id, [mondayMorning()]).expect(200);
      const res = await get(asOwnerA(), '/directory', {
        branchId: a.branchId,
      }).expect(200);
      expect(namesOf(res.body)).toEqual(['Ana Doctor']);
      expect(
        (
          await get(asOwnerA(), '/directory', { branchId: b.branchId }).expect(
            200,
          )
        ).body.data,
      ).toEqual([]);
    });

    it('pages and refuses bad query values', async () => {
      const page = await get(asOwnerA(), '/directory', {
        page: 2,
        pageSize: 2,
      }).expect(200);
      expect(page.body.data).toHaveLength(2);
      expect(page.body.meta.totalPages).toBe(3);
      for (const query of [
        { pageSize: 101 },
        { branchId: 'x' },
        { practitionersOnly: 'yes' },
      ]) {
        await get(asOwnerA(), '/directory', query).expect(400);
      }
    });
  });

  describe('GET /me: practitionerProfileId', () => {
    const practitionerIdFor = async (token: string) =>
      (await get(token, '/me').expect(200)).body.data.practitionerProfileId;

    it('is the active clinic’s active profile, null elsewhere', async () => {
      const profile = await createProfile(a, 'm@example.com');
      expect(await practitionerIdFor(as(a, 'm@example.com'))).toBe(profile.id);
      expect(await practitionerIdFor(as(b, 'm@example.com'))).toBeNull();
      expect(await practitionerIdFor(bearer(sharedUserId, null))).toBeNull();
      expect(await practitionerIdFor(asRecepA())).toBeNull();
    });

    it('is null once the profile is deactivated or the membership suspended', async () => {
      const profile = await createProfile(a, 'm@example.com');
      await send('patch', asOwnerA(), `/practitioners/${profile.id}`, {
        isActive: false,
      }).expect(200);
      expect(await practitionerIdFor(as(a, 'm@example.com'))).toBeNull();
      await send('patch', asOwnerA(), `/practitioners/${profile.id}`, {
        isActive: true,
      }).expect(200);
      await owner.tenantMembership.update({
        where: { id: member(a, 'm@example.com').membershipId },
        data: { status: 'suspended' },
      });
      expect(await practitionerIdFor(as(a, 'm@example.com'))).toBeNull();
    });
  });

  describe('GET /me: membershipId', () => {
    const membershipIdFor = async (token: string) =>
      (await get(token, '/me').expect(200)).body.data.membershipId;

    it('is your own membership in the active clinic, with or without a profile', async () => {
      expect(await membershipIdFor(as(a, 'm@example.com'))).toBe(
        member(a, 'm@example.com').membershipId,
      );
      expect(await membershipIdFor(as(b, 'm@example.com'))).toBe(
        member(b, 'm@example.com').membershipId,
      );
      expect(await membershipIdFor(asRecepA())).toBe(
        member(a, 'a-recep@example.com').membershipId,
      );
    });

    it('matches the membershipId the doctor is booked under', async () => {
      const profile = await createProfile(a, 'm@example.com');
      const profileResponse = await get(
        asOwnerA(),
        `/practitioners/${profile.id}`,
      ).expect(200);
      expect(await membershipIdFor(as(a, 'm@example.com'))).toBe(
        profileResponse.body.data.membershipId,
      );
    });

    it('is null without an active clinic or with a membership that is not active', async () => {
      expect(await membershipIdFor(bearer(sharedUserId, null))).toBeNull();
      await owner.tenantMembership.update({
        where: { id: member(a, 'm@example.com').membershipId },
        data: { status: 'suspended' },
      });
      expect(await membershipIdFor(as(a, 'm@example.com'))).toBeNull();
    });
  });

  describe('isolation: Clinic B’s profile from Clinic A’s side', () => {
    it.each([
      ['GET profile', (id: string) => get(asOwnerA(), `/practitioners/${id}`)],
      [
        'PATCH profile',
        (id: string) =>
          send('patch', asOwnerA(), `/practitioners/${id}`, {
            displayName: 'Hacked',
          }),
      ],
      ['PUT schedule', (id: string) => setSchedule(asOwnerA(), id, [])],
      [
        'GET availability',
        (id: string) => availability(asOwnerA(), id, a.branchId),
      ],
    ])('%s answers 404 and changes nothing', async (_label, call) => {
      const profile = await createProfile(
        b,
        'b-doctor@example.com',
        asOwnerB(),
      );
      await setSchedule(asOwnerB(), profile.id, [
        { ...mondayMorning(), branchId: b.branchId },
      ]).expect(200);
      const snapshot = async () => ({
        profiles: await owner.practitionerProfile.findMany(),
        blocks: await owner.practitionerSchedule.findMany(),
      });
      const before = await snapshot();
      await call(profile.id).expect(404);
      expect(await snapshot()).toEqual(before);
    });

    it('availability with Clinic B’s branch is 404', async () => {
      const profile = await createProfile();
      await availability(asOwnerA(), profile.id, b.branchId).expect(404);
    });
  });
});
