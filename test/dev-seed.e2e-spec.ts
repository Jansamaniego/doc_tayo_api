import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { DEV_SEED, DEV_SEED_PATIENTS, seedDev } from '../src/dev/seed.js';
import { getBranchDate } from '../src/common/time/branch-day.js';
import {
  TENANT_APPEND_ONLY_MODELS,
  TENANT_OWNED_MODELS,
} from '../src/prisma/tenant-owned-models.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import { permissionsOfRole } from './support/tenancy-fixtures.js';
import { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';

describe('development seed (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({ productionAuthenticator: true });
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });
  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    await resetTenancyData(owner);
  });

  const login = (email: string) =>
    request(app.getHttpServer())
      .post('/api/v1/auth/login')
      .send({ email, password: DEV_SEED.password });

  it('creates a clinic whose owner can sign in right away and manage it', async () => {
    const result = await seedDev(app);
    expect(result.created).toBe(true);

    const res = await login(DEV_SEED.ownerEmail).expect(200);
    expect(res.body.data.activeTenantId).toBe(result.tenantId);
    expect(res.body.data.memberships).toEqual([
      expect.objectContaining({
        tenantName: DEV_SEED.clinicName,
        roles: [{ key: 'owner', name: 'Owner' }],
      }),
    ]);
    const auth = {
      Authorization: `Bearer ${res.body.data.accessToken as string}`,
    };

    const me = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set(auth)
      .expect(200);
    expect(me.body.data.permissions).toContain('branches.manage');
    const branches = await request(app.getHttpServer())
      .get('/api/v1/branches')
      .set(auth)
      .expect(200);
    expect(
      branches.body.data.map((b: { name: string }) => b.name).sort(),
    ).toEqual(['Main', DEV_SEED.secondBranchName].sort());
  });

  it('also creates a receptionist, so the frontend can see a restricted role', async () => {
    await seedDev(app);
    const res = await login(DEV_SEED.receptionistEmail).expect(200);
    const auth = {
      Authorization: `Bearer ${res.body.data.accessToken as string}`,
    };
    const me = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set(auth)
      .expect(200);
    expect(me.body.data.permissions).toEqual(permissionsOfRole('receptionist'));
    await request(app.getHttpServer())
      .post('/api/v1/branches')
      .set(auth)
      .send({ name: 'Nope' })
      .expect(403);
  });

  it('also creates a clinic admin who manages staff but is not an owner', async () => {
    await seedDev(app);
    const res = await login(DEV_SEED.clinicAdminEmail).expect(200);
    expect(res.body.data.memberships).toEqual([
      expect.objectContaining({
        tenantName: DEV_SEED.clinicName,
        roles: [{ key: 'clinic_admin', name: 'Clinic Admin' }],
      }),
    ]);
    const auth = {
      Authorization: `Bearer ${res.body.data.accessToken as string}`,
    };
    const me = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set(auth)
      .expect(200);
    expect(me.body.data.permissions).toEqual(
      expect.arrayContaining([
        'members.read',
        'members.manage',
        'members.invite',
      ]),
    );
    const members = await request(app.getHttpServer())
      .get('/api/v1/members')
      .set(auth)
      .expect(200);
    expect(
      members.body.data.map((m: { email: string }) => m.email).sort(),
    ).toEqual(
      [
        DEV_SEED.ownerEmail,
        DEV_SEED.clinicAdminEmail,
        DEV_SEED.doctorEmail,
        DEV_SEED.nurseEmail,
        DEV_SEED.receptionistEmail,
        DEV_SEED.multiClinicEmail,
      ].sort(),
    );
  });

  it('also creates a doctor, who has no access to the staff screens', async () => {
    await seedDev(app);
    const res = await login(DEV_SEED.doctorEmail).expect(200);
    expect(res.body.data.memberships).toEqual([
      expect.objectContaining({ roles: [{ key: 'doctor', name: 'Doctor' }] }),
    ]);
    const auth = {
      Authorization: `Bearer ${res.body.data.accessToken as string}`,
    };
    const me = await request(app.getHttpServer())
      .get('/api/v1/me')
      .set(auth)
      .expect(200);
    expect(me.body.data.permissions).toEqual(permissionsOfRole('doctor'));
    await request(app.getHttpServer())
      .get('/api/v1/members')
      .set(auth)
      .expect(403);
  });

  it('running again restores a seeded member who was suspended, removed or re-roled', async () => {
    const { tenantId } = await seedDev(app);
    const membershipOf = (email: string) =>
      owner.tenantMembership.findFirstOrThrow({
        where: { tenantId, user: { email } },
        select: {
          id: true,
          status: true,
          removedAt: true,
          roles: { select: { role: { select: { key: true } } } },
        },
      });
    const doctorMembership = await membershipOf(DEV_SEED.doctorEmail);
    const nurseRole = await owner.role.findUniqueOrThrow({
      where: { tenantId_key: { tenantId, key: 'nurse' } },
    });
    await owner.tenantMembership.update({
      where: { id: doctorMembership.id },
      data: { status: 'suspended' },
    });
    await owner.membershipRole.deleteMany({
      where: { membershipId: doctorMembership.id },
    });
    await owner.membershipRole.create({
      data: {
        tenantId,
        membershipId: doctorMembership.id,
        roleId: nurseRole.id,
      },
    });
    const clinicAdminMembership = await membershipOf(DEV_SEED.clinicAdminEmail);
    await owner.tenantMembership.update({
      where: { id: clinicAdminMembership.id },
      data: { status: 'removed', removedAt: new Date() },
    });

    await seedDev(app);

    for (const [email, roleKey] of [
      [DEV_SEED.doctorEmail, 'doctor'],
      [DEV_SEED.clinicAdminEmail, 'clinic_admin'],
      [DEV_SEED.receptionistEmail, 'receptionist'],
    ] as const) {
      const restored = await membershipOf(email);
      expect(restored.status).toBe('active');
      expect(restored.removedAt).toBeNull();
      expect(restored.roles.map((link) => link.role.key)).toEqual([roleKey]);
    }
    await login(DEV_SEED.doctorEmail).expect(200);
    await login(DEV_SEED.clinicAdminEmail).expect(200);
  });

  it('also creates a platform admin who reaches /admin but no clinic', async () => {
    await seedDev(app);
    const res = await login(DEV_SEED.platformAdminEmail).expect(200);
    const auth = {
      Authorization: `Bearer ${res.body.data.accessToken as string}`,
    };
    expect(res.body.data.memberships).toEqual([]);
    await request(app.getHttpServer())
      .get('/api/v1/admin/tenants')
      .set(auth)
      .expect(200);
  });

  it('also creates a second clinic with its own active owner, so there is a clinic to switch to', async () => {
    await seedDev(app);
    const res = await login(DEV_SEED.secondClinicOwnerEmail).expect(200);
    expect(res.body.data.memberships).toEqual([
      expect.objectContaining({
        tenantName: DEV_SEED.secondClinicName,
        roles: [{ key: 'owner', name: 'Owner' }],
      }),
    ]);
    const auth = {
      Authorization: `Bearer ${res.body.data.accessToken as string}`,
    };
    const members = await request(app.getHttpServer())
      .get('/api/v1/members')
      .set(auth)
      .expect(200);
    // Another clinic's people never show up here.
    expect(
      members.body.data.map((m: { email: string }) => m.email).sort(),
    ).toEqual(
      [DEV_SEED.secondClinicOwnerEmail, DEV_SEED.multiClinicEmail].sort(),
    );
  });

  it('also creates one account that belongs to both clinics, with a different role in each', async () => {
    await seedDev(app);
    const res = await login(DEV_SEED.multiClinicEmail).expect(200);
    // Two clinics, so nothing is chosen for them: they pick one.
    expect(res.body.data.activeTenantId).toBeNull();
    const memberships = res.body.data.memberships as {
      tenantName: string;
      roles: { key: string }[];
    }[];
    const rolesByClinic = Object.fromEntries(
      memberships.map((m) => [m.tenantName, m.roles.map((r) => r.key)]),
    );
    expect(rolesByClinic).toEqual({
      [DEV_SEED.clinicName]: ['clinic_admin'],
      [DEV_SEED.secondClinicName]: ['doctor'],
    });

    const auth = {
      Authorization: `Bearer ${res.body.data.accessToken as string}`,
    };
    const list = await request(app.getHttpServer())
      .get('/api/v1/me/memberships')
      .set(auth)
      .expect(200);
    const clinicId = (name: string): string =>
      (list.body.data as { tenantId: string; tenantName: string }[]).find(
        (m) => m.tenantName === name,
      )!.tenantId;
    const permissionsIn = async (tenantId: string) => {
      const switched = await request(app.getHttpServer())
        .post('/api/v1/auth/switch-tenant')
        .set(auth)
        .send({ tenantId })
        .expect(200);
      return switched.body.data.permissions as string[];
    };
    expect(await permissionsIn(clinicId(DEV_SEED.clinicName))).toContain(
      'members.manage',
    );
    expect(await permissionsIn(clinicId(DEV_SEED.secondClinicName))).toEqual(
      permissionsOfRole('doctor'),
    );
  });

  it('running again puts the shared account back in both clinics', async () => {
    await seedDev(app);
    await owner.tenantMembership.updateMany({
      where: { user: { email: DEV_SEED.multiClinicEmail } },
      data: { status: 'removed', removedAt: new Date() },
    });
    await seedDev(app);
    const res = await login(DEV_SEED.multiClinicEmail).expect(200);
    expect(res.body.data.memberships).toHaveLength(2);
  });

  it('is idempotent: running again creates nothing new and the logins still work', async () => {
    const first = await seedDev(app);
    const second = await seedDev(app);
    expect(second.created).toBe(false);
    expect(second.tenantId).toBe(first.tenantId);
    expect(await owner.tenant.count()).toBe(2);
    // The nurse account (5.4) made these seven into eight.
    expect(await owner.user.count()).toBe(8);
    expect(await owner.tenantMembership.count()).toBe(8);
    expect(await owner.membershipRole.count()).toBe(8);
    expect(await owner.branch.count()).toBe(3);
    await login(DEV_SEED.ownerEmail).expect(200);
    await login(DEV_SEED.receptionistEmail).expect(200);
    await login(DEV_SEED.clinicAdminEmail).expect(200);
    await login(DEV_SEED.doctorEmail).expect(200);
    await login(DEV_SEED.platformAdminEmail).expect(200);
    await login(DEV_SEED.secondClinicOwnerEmail).expect(200);
    await login(DEV_SEED.multiClinicEmail).expect(200);
  });

  // plans/04-core-clinic-apis.md M8: the whole seed, every tenant table.
  it('running again adds no row to any tenant table, nor a user or an audit row', async () => {
    const countEveryTable = async () => {
      const rowCounts: Record<string, number> = {
        User: await owner.user.count(),
      };
      for (const modelName of [
        ...TENANT_OWNED_MODELS,
        ...TENANT_APPEND_ONLY_MODELS,
      ]) {
        const delegate = (
          owner as unknown as Record<string, { count: () => Promise<number> }>
        )[modelName.charAt(0).toLowerCase() + modelName.slice(1)]!;
        rowCounts[modelName] = await delegate.count();
      }
      return rowCounts;
    };
    await seedDev(app);
    const afterFirstRun = await countEveryTable();
    await seedDev(app);
    expect(await countEveryTable()).toEqual(afterFirstRun);
  });

  it('leaves no usable setup link behind (the owner is already active)', async () => {
    await seedDev(app);
    const open = await owner.userToken.count({
      where: { type: 'account_setup', usedAt: null },
    });
    expect(open).toBe(0);
  });

  describe('sample patients (sub-phase 5.1)', () => {
    const patientsOf = (slug: string) =>
      owner.patient.findMany({
        where: { tenant: { slug } },
        orderBy: { patientNumber: 'asc' },
      });

    it('registers the sample patients in both clinics through the real registration, numbered from P-000001', async () => {
      await seedDev(app);
      const sunrise = await patientsOf(DEV_SEED.clinicSlug);
      const lakeside = await patientsOf(DEV_SEED.secondClinicSlug);

      expect(sunrise).toHaveLength(DEV_SEED_PATIENTS.sunrise.length);
      expect(lakeside).toHaveLength(DEV_SEED_PATIENTS.lakeside.length);
      expect(sunrise.map((p) => p.patientNumber)).toEqual(
        sunrise.map((_, index) => `P-${String(index + 1).padStart(6, '0')}`),
      );
      expect(lakeside[0]!.patientNumber).toBe('P-000001');
      // Variety the screens need: an accented name, a child with a guardian,
      // a pair that is a likely duplicate, and one archived patient.
      expect(sunrise.some((p) => /[ñé]/i.test(p.firstName + p.lastName))).toBe(
        true,
      );
      expect(sunrise.some((p) => p.guardianName !== null)).toBe(true);
      expect(sunrise.filter((p) => p.archivedAt !== null)).toHaveLength(1);
      const phones = sunrise.map((p) => p.phone).filter(Boolean);
      expect(new Set(phones).size).toBeLessThan(phones.length);
      // Registered by the real service: audited, and by a real member.
      expect(
        await owner.auditLog.count({ where: { action: 'patient.registered' } }),
      ).toBe(sunrise.length + lakeside.length);
      expect(sunrise.every((p) => p.createdByMembershipId)).toBe(true);
    });

    it('running again creates nothing new and keeps every number', async () => {
      await seedDev(app);
      const before = await owner.patient.findMany({
        orderBy: [{ tenantId: 'asc' }, { patientNumber: 'asc' }],
      });
      await seedDev(app);
      const after = await owner.patient.findMany({
        orderBy: [{ tenantId: 'asc' }, { patientNumber: 'asc' }],
      });
      expect(after).toEqual(before);
    });

    it('a seeded patient who was archived by hand keeps the seed idempotent (no re-registration)', async () => {
      await seedDev(app);
      await owner.patient.updateMany({
        where: { email: { endsWith: '@patients.test' }, archivedAt: null },
        data: { archivedAt: new Date(), archiveReason: 'test' },
      });
      await seedDev(app);
      expect(await owner.patient.count()).toBe(
        DEV_SEED_PATIENTS.sunrise.length + DEV_SEED_PATIENTS.lakeside.length,
      );
    });

    it('a doctor of the clinic can find them through the API', async () => {
      await seedDev(app);
      const res = await login(DEV_SEED.doctorEmail).expect(200);
      const list = await request(app.getHttpServer())
        .get('/api/v1/patients')
        .set('Authorization', `Bearer ${res.body.data.accessToken as string}`)
        .expect(200);
      expect(list.body.meta.totalItems).toBe(
        DEV_SEED_PATIENTS.sunrise.filter((p) => !p.archived).length,
      );
    });
  });

  describe('sample services (sub-phase 5.2)', () => {
    const seededServices = async () =>
      (await owner.service.findMany({ include: { tenant: true } }))
        .map(
          (s) =>
            `${s.tenant.slug}|${s.name}|${s.defaultDurationMinutes}|${s.price?.toFixed(2) ?? '-'}|${s.isActive}`,
        )
        .sort();

    it('gives both clinics a price list around the default service, once', async () => {
      await seedDev(app);
      await seedDev(app);
      const sunrise = DEV_SEED.clinicSlug;
      const lakeside = DEV_SEED.secondClinicSlug;
      expect(await seededServices()).toEqual(
        [
          `${sunrise}|General consultation|30|-|true`,
          `${sunrise}|Follow-up|15|300.00|true`,
          `${sunrise}|Pediatric check-up|30|600.00|true`,
          `${sunrise}|Wound dressing|20|250.00|true`,
          `${sunrise}|Medical certificate|10|150.00|false`,
          `${lakeside}|General consultation|30|-|true`,
          `${lakeside}|Vaccination|15|350.00|true`,
        ].sort(),
      );
    });

    it('keeps a price someone changed', async () => {
      await seedDev(app);
      await owner.service.updateMany({
        where: { name: 'Follow-up' },
        data: { price: '999.00' },
      });
      await seedDev(app);
      const followUps = await owner.service.findMany({
        where: { name: 'Follow-up' },
      });
      expect(followUps.map((s) => s.price?.toFixed(2))).toEqual(['999.00']);
    });
  });

  describe('sample practitioners (sub-phase 5.2)', () => {
    it('gives each seeded doctor a profile and a weekly schedule, once', async () => {
      await seedDev(app);
      await seedDev(app);
      const profiles = await owner.practitionerProfile.findMany({
        include: {
          schedules: true,
          membership: { include: { user: true, tenant: true } },
        },
      });
      expect(
        profiles
          .map((p) => `${p.membership.tenant.slug}:${p.membership.user.email}`)
          .sort(),
      ).toEqual(
        [
          `${DEV_SEED.clinicSlug}:${DEV_SEED.doctorEmail}`,
          `${DEV_SEED.secondClinicSlug}:${DEV_SEED.multiClinicEmail}`,
        ].sort(),
      );
      for (const profile of profiles) {
        expect(profile.schedules.length).toBeGreaterThanOrEqual(5);
      }
    });

    it('does not overwrite a schedule someone changed', async () => {
      await seedDev(app);
      await owner.practitionerSchedule.deleteMany();
      await seedDev(app);
      expect(await owner.practitionerSchedule.count()).toBe(0);
    });

    it('the doctor sees their own profile id on GET /me', async () => {
      await seedDev(app);
      const res = await login(DEV_SEED.doctorEmail).expect(200);
      const me = await request(app.getHttpServer())
        .get('/api/v1/me')
        .set('Authorization', `Bearer ${res.body.data.accessToken as string}`)
        .expect(200);
      expect(me.body.data.practitionerProfileId).toMatch(/^[0-9a-f-]{36}$/);
    });
  });

  describe('sample appointments (sub-phase 5.3)', () => {
    const appointmentsOf = (tenantId: string) =>
      owner.appointment.findMany({
        where: { tenantId },
        orderBy: { startsAt: 'asc' },
        include: { service: true, branch: true },
      });
    const manilaDate = (daysAhead = 0) =>
      getBranchDate({
        instant: new Date(Date.now() + daysAhead * 24 * 60 * 60 * 1000),
        timeZone: 'Asia/Manila',
      });

    it('seeds today and tomorrow at Sunrise, and one appointment today at Lakeside', async () => {
      const { tenantId } = await seedDev(app);
      const sunrise = await appointmentsOf(tenantId);
      const onDay = (date: string) =>
        sunrise.filter(
          (row) =>
            getBranchDate({
              instant: row.startsAt,
              timeZone: 'Asia/Manila',
            }) === date,
        );
      expect(
        onDay(manilaDate())
          .map((row) => `${row.kind} ${row.status}`)
          .sort(),
      ).toEqual([
        'scheduled cancelled',
        // Checked in, then completed by the seeded signed consultation (5.4).
        'scheduled completed',
        'scheduled scheduled',
        'scheduled scheduled',
        'scheduled scheduled',
        'walk_in checked_in',
      ]);
      expect(onDay(manilaDate(1))).toHaveLength(1);
      expect(sunrise.every((row) => row.branch.name === 'Main')).toBe(true);
      expect(sunrise.some((row) => row.service?.name === 'Follow-up')).toBe(
        true,
      );
      expect(
        await owner.appointment.count({
          where: { tenantId: { not: tenantId } },
        }),
      ).toBe(1);
    });

    it('running again the same day creates nothing new', async () => {
      await seedDev(app);
      const first = await owner.appointment.count();
      await seedDev(app);
      expect(await owner.appointment.count()).toBe(first);
    });
  });
  describe('sample consultations (sub-phase 5.4)', () => {
    it('also creates a nurse, who records intake but cannot write notes', async () => {
      await seedDev(app);
      const res = await login(DEV_SEED.nurseEmail).expect(200);
      const auth = {
        Authorization: `Bearer ${res.body.data.accessToken as string}`,
      };
      const me = await request(app.getHttpServer())
        .get('/api/v1/me')
        .set(auth)
        .expect(200);
      expect(me.body.data.permissions).toEqual(permissionsOfRole('nurse'));
    });

    it('seeds a nurse’s draft for the walk-in and a signed, amended consultation for the checked-in visit', async () => {
      const { tenantId } = await seedDev(app);
      const encounters = await owner.encounter.findMany({
        where: { tenantId },
        include: {
          appointment: true,
          vitalSigns: true,
          diagnoses: true,
          amendments: true,
          prescription: { include: { items: true } },
          createdByMember: { include: { user: true } },
        },
      });
      expect(encounters.map((row) => row.status).sort()).toEqual([
        'draft',
        'finalized',
      ]);
      const draft = encounters.find((row) => row.status === 'draft')!;
      expect(draft.appointment?.kind).toBe('walk_in');
      expect(draft.createdByMember.user.email).toBe(DEV_SEED.nurseEmail);
      expect(draft.chiefComplaint).not.toBeNull();
      expect(draft.vitalSigns).toHaveLength(1);
      const signed = encounters.find((row) => row.status === 'finalized')!;
      expect(signed.appointment?.status).toBe('completed');
      expect(signed.assessment).not.toBeNull();
      expect(signed.diagnoses).toHaveLength(2);
      expect(signed.diagnoses.filter((row) => row.isPrimary)).toHaveLength(1);
      expect(signed.diagnoses.some((row) => row.icd10Code !== null)).toBe(true);
      expect(signed.amendments).toHaveLength(1);
      expect(signed.prescription).toMatchObject({
        prescriptionNumber: 'RX-000001',
        prescriberPrcLicenseNumber: '0000001',
        prescriberPtrNumber: 'PTR-DEV-1',
        prescriberHeaderLines: [
          'Diplomate, Philippine Academy of Family Physicians',
        ],
        clinicHoursLines: ['Mon–Fri 9:00 AM–12:00 PM, 1:00 PM–5:00 PM'],
        paperSize: 'half_letter',
      });
      expect(signed.prescription?.prescriberFooterNote).not.toBeNull();
      expect(signed.prescription?.signatureId).not.toBeNull();
      expect(signed.prescription?.items).toHaveLength(2);
      expect(draft.prescription?.prescriptionNumber).toBeNull();
      expect(draft.prescription?.items).toHaveLength(1);
      expect(
        await owner.encounter.count({ where: { tenantId: { not: tenantId } } }),
      ).toBe(0);
    });

    it('running again the same day creates nothing new', async () => {
      await seedDev(app);
      const counts = async () => [
        await owner.encounter.count(),
        await owner.vitalSigns.count(),
        await owner.diagnosis.count(),
        await owner.encounterAmendment.count(),
        await owner.prescription.count(),
        await owner.prescriptionItem.count(),
        await owner.prescriptionTemplate.count(),
        await owner.practitionerSignature.count(),
        await owner.prescriptionShareLink.count(),
      ];
      const first = await counts();
      await seedDev(app);
      expect(await counts()).toEqual(first);
    });

    it('gives the issued RX-000001 an active share link and answers its URL, which opens the prescription', async () => {
      const { prescriptionShareUrl } = await seedDev(app);
      const [link] = await owner.prescriptionShareLink.findMany({
        include: { prescription: true },
      });
      expect(link).toMatchObject({
        revokedAt: null,
        prescription: { prescriptionNumber: 'RX-000001' },
      });
      expect(prescriptionShareUrl).toMatch(/\/rx\/[A-Za-z0-9_-]{43}$/);
      const opened = await request(app.getHttpServer())
        .get(
          `/api/v1/public/prescriptions/${prescriptionShareUrl!.split('/rx/')[1]}`,
        )
        .expect(200);
      expect(opened.body.data.prescription.prescriptionNumber).toBe(
        'RX-000001',
      );
      expect((await seedDev(app)).prescriptionShareUrl).toBe(
        prescriptionShareUrl,
      );
    });

    it('the doctor reads the signed consultation through the API', async () => {
      await seedDev(app);
      const res = await login(DEV_SEED.doctorEmail).expect(200);
      const auth = {
        Authorization: `Bearer ${res.body.data.accessToken as string}`,
      };
      const signed = await owner.encounter.findFirstOrThrow({
        where: { status: 'finalized' },
      });
      const read = await request(app.getHttpServer())
        .get(`/api/v1/encounters/${signed.id}`)
        .set(auth)
        .expect(200);
      expect(read.body.data.amendments).toHaveLength(1);
      expect(read.body.data.prescription).toMatchObject({
        prescriptionNumber: 'RX-000001',
      });
    });
  });

  describe('sample clinical summaries (sub-phase 5.4a)', () => {
    const sunrisePatient = (firstName: string, middleName: string | null) =>
      owner.patient.findFirstOrThrow({
        where: {
          tenant: { slug: DEV_SEED.clinicSlug },
          firstName,
          middleName,
        },
      });
    const readSummary = async (patientId: string) => {
      const res = await login(DEV_SEED.doctorEmail).expect(200);
      return (
        await request(app.getHttpServer())
          .get(`/api/v1/patients/${patientId}/clinical-summary`)
          .query({ includeEnteredInError: true })
          .set('Authorization', `Bearer ${res.body.data.accessToken as string}`)
          .expect(200)
      ).body.data as {
        allergyState: string;
        allergies: { substance: string; severity: string; status: string }[];
        conditions: { description: string; status: string }[];
        medications: { genericName: string; status: string }[];
        history: { category: string; status: string }[];
      };
    };
    const statusesOf = (entries: { status: string }[]) =>
      entries.map((entry) => entry.status).sort();

    it('gives five Sunrise patients the histories of the plan, read by the doctor in one request', async () => {
      await seedDev(app);
      const pedro = await readSummary((await sunrisePatient('Pedro', null)).id);
      expect(pedro.allergyState).toBe('has_allergies');
      expect(statusesOf(pedro.conditions)).toEqual([
        'active',
        'active',
        'resolved',
      ]);
      expect(statusesOf(pedro.medications)).toEqual([
        'current',
        'current',
        'stopped',
      ]);
      expect(pedro.history.map((entry) => entry.category).sort()).toEqual([
        'family',
        'social',
        'surgery',
      ]);

      const maria = await readSummary((await sunrisePatient('Maria', null)).id);
      expect(maria.allergies).toEqual([
        expect.objectContaining({
          substance: 'Penicillin',
          severity: 'severe',
        }),
      ]);
      expect(maria.conditions).toEqual([
        expect.objectContaining({ description: 'Asthma', status: 'active' }),
      ]);

      const lourdes = await readSummary(
        (await sunrisePatient('Lourdes', null)).id,
      );
      expect(lourdes.conditions.length).toBeGreaterThanOrEqual(2);
      expect(lourdes.medications.length).toBeGreaterThanOrEqual(2);
      expect(lourdes.history.map((entry) => entry.category)).toContain(
        'hospitalisation',
      );
      expect(
        [
          ...lourdes.allergies,
          ...lourdes.conditions,
          ...lourdes.medications,
          ...lourdes.history,
        ].filter((entry) => entry.status === 'entered_in_error'),
      ).toHaveLength(1);

      const angela = await readSummary(
        (await sunrisePatient('Angela', null)).id,
      );
      expect(angela).toMatchObject({
        allergyState: 'no_known_allergies',
        allergies: [],
        conditions: [],
        medications: [],
        history: [],
      });

      const mariaTheresa = await readSummary(
        (await sunrisePatient('Maria', 'Theresa')).id,
      );
      expect(mariaTheresa.allergyState).toBe('not_assessed');

      // Recorded through the real services: audited, by the doctor.
      expect(
        await owner.auditLog.count({
          where: { action: 'patient_allergy.recorded' },
        }),
      ).toBe(await owner.patientAllergy.count());
      expect(
        await owner.patientCondition.count({
          where: { tenant: { slug: { not: DEV_SEED.clinicSlug } } },
        }),
      ).toBe(0);
    });

    it('running again, even after the patients were archived by hand, creates nothing new', async () => {
      await seedDev(app);
      const counts = async () => [
        await owner.patientAllergy.count(),
        await owner.patientAllergyAssessment.count(),
        await owner.patientCondition.count(),
        await owner.patientMedication.count(),
        await owner.patientHistoryEntry.count(),
      ];
      const first = await counts();
      await owner.patient.updateMany({
        data: { archivedAt: new Date(), archiveReason: 'test' },
      });
      await seedDev(app);
      expect(await counts()).toEqual(first);
    });
  });
});
