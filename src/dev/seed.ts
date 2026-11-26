import type { INestApplicationContext } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { appConfig } from '../config/configuration.js';
import { RequestContext } from '../context/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { CreatePatientDto } from '../modules/patients/dto/patient.dto.js';
import type { CreatePractitionerProfileDto } from '../modules/practitioners/dto/practitioner.dto.js';
import type {
  CreateServiceDto,
  UpdateServiceDto,
} from '../modules/service-catalog/dto/service.dto.js';
import { ServiceCatalogService } from '../modules/service-catalog/services.service.js';
import { PatientRecordsService } from '../modules/patients/records/patient-records.service.js';
import { PatientRegistrationService } from '../modules/patients/registration/patient-registration.service.js';
import { PractitionerProfilesService } from '../modules/practitioners/profiles/practitioner-profiles.service.js';
import { PractitionerSchedulesService } from '../modules/practitioners/schedules/practitioner-schedules.service.js';
import { PasswordHasher } from '../modules/auth/password/password-hasher.js';
import { TenantOnboardingService } from '../modules/tenants/tenant-onboarding.service.js';

/**
 * Fixed development data so a frontend developer can sign in immediately.
 * The password is public and the accounts exist only where this seed was run:
 * it refuses to run in production.
 */
export const DEV_SEED = {
  clinicName: 'Sunrise Clinic',
  clinicSlug: 'sunrise-clinic',
  ownerEmail: 'owner@sunrise.test',
  ownerFullName: 'Dr. Olivia Owner',
  receptionistEmail: 'reception@sunrise.test',
  receptionistFullName: 'Rhea Receptionist',
  clinicAdminEmail: 'clinic-admin@sunrise.test',
  clinicAdminFullName: 'Ada Admin',
  doctorEmail: 'doctor@sunrise.test',
  doctorFullName: 'Dr. Dan Doctor',
  platformAdminEmail: 'admin@doctayo.test',
  platformAdminFullName: 'Pat Platform',
  secondBranchName: 'Quezon City Annex',
  // A second clinic, and one account that belongs to both (to try the clinic picker and switcher).
  secondClinicName: 'Lakeside Family Clinic',
  secondClinicSlug: 'lakeside-clinic',
  secondClinicOwnerEmail: 'owner@lakeside.test',
  secondClinicOwnerFullName: 'Dr. Lia Lakeside',
  multiClinicEmail: 'multi@doctayo.test',
  multiClinicFullName: 'Maya Multi',
  password: 'dev-password-change-me-123',
} as const;

/** A sample patient; the e-mail (always `@patients.test`) is how the seed recognises it on a re-run. */
interface SamplePatient extends CreatePatientDto {
  email: string;
  /** Archived right after registering (so the screens can show an archived patient). */
  archived?: boolean;
}

/**
 * Sample patients (sub-phase 5.1): accents, a child with a guardian, a likely
 * duplicate pair (same phone) for the duplicate check, an archived patient.
 * Registered through the real registration service, so numbers and audit
 * entries are what the API produces. The service takes validated input, so
 * phone numbers are written in their stored (E.164) form here.
 */
export const DEV_SEED_PATIENTS: {
  sunrise: SamplePatient[];
  lakeside: SamplePatient[];
} = {
  sunrise: [
    {
      firstName: 'Juan',
      lastName: 'Dela Cruz',
      sex: 'male',
      birthDate: '1985-03-14',
      phone: '+639171234567',
      email: 'juan.delacruz@patients.test',
      city: 'Quezon City',
      notes: 'Prefers Tagalog.',
    },
    {
      firstName: 'Maria',
      lastName: 'Santos',
      sex: 'female',
      birthDate: '1990-05-01',
      phone: '+639181112222',
      email: 'maria.santos@patients.test',
      allergies: 'Penicillin',
    },
    {
      firstName: 'Maria',
      middleName: 'Theresa',
      lastName: 'Santos',
      sex: 'female',
      birthDate: '1990-05-01',
      phone: '+639181112222',
      email: 'maria.theresa.santos@patients.test',
    },
    {
      firstName: 'José',
      lastName: 'Peña',
      sex: 'male',
      birthDate: '1972-11-30',
      phone: '+639193334444',
      email: 'jose.pena@patients.test',
      city: 'Pasig',
    },
    {
      firstName: 'Angela',
      lastName: 'Reyes',
      sex: 'female',
      birthDate: '2024-08-10',
      guardianName: 'Carmen Reyes',
      guardianPhone: '+639175550001',
      email: 'angela.reyes@patients.test',
    },
    {
      firstName: 'Pedro',
      lastName: 'Bautista',
      suffix: 'Jr.',
      sex: 'male',
      birthDate: '1960-01-20',
      phone: '+639205556666',
      email: 'pedro.bautista@patients.test',
      city: 'Pasig',
    },
    {
      firstName: 'Lourdes',
      lastName: 'Navarro',
      sex: 'female',
      birthDate: '1948-07-07',
      email: 'lourdes.navarro@patients.test',
      notes: 'Senior citizen. Prefers a morning appointment.',
    },
    {
      firstName: 'Ramon',
      lastName: 'Villanueva',
      sex: 'male',
      birthDate: '1995-12-25',
      phone: '+639217778888',
      email: 'ramon.villanueva@patients.test',
      archived: true,
    },
  ],
  lakeside: [
    {
      firstName: 'Liza',
      lastName: 'Mendoza',
      sex: 'female',
      birthDate: '1988-02-02',
      phone: '+639177770001',
      email: 'liza.mendoza@patients.test',
    },
    {
      firstName: 'Carlo',
      lastName: 'Mendoza',
      sex: 'male',
      birthDate: '2015-06-06',
      guardianName: 'Liza Mendoza',
      guardianPhone: '+639177770001',
      email: 'carlo.mendoza@patients.test',
    },
  ],
};

type SampleService = CreateServiceDto & Pick<UpdateServiceDto, 'isActive'>;

/** Besides the default service each clinic gets at onboarding. */
const DEV_SEED_SERVICES: {
  sunrise: SampleService[];
  lakeside: SampleService[];
} = {
  sunrise: [
    { name: 'Follow-up', defaultDurationMinutes: 15, price: '300.00' },
    { name: 'Pediatric check-up', defaultDurationMinutes: 30, price: '600.00' },
    { name: 'Wound dressing', defaultDurationMinutes: 20, price: '250.00' },
    {
      name: 'Medical certificate',
      defaultDurationMinutes: 10,
      price: '150.00',
      isActive: false,
    },
  ],
  lakeside: [
    { name: 'Vaccination', defaultDurationMinutes: 15, price: '350.00' },
  ],
};

const WEEKDAYS_MONDAY_TO_FRIDAY = [1, 2, 3, 4, 5];

/** Office hours on the given weekdays, with a lunch break. */
const officeHours = (branchName: string, weekdays: number[]) =>
  weekdays.flatMap((weekday) => [
    { branchName, weekday, startsAt: '09:00', endsAt: '12:00' },
    { branchName, weekday, startsAt: '13:00', endsAt: '17:00' },
  ]);

export interface SeedResult {
  /** False when the clinic already existed (nothing duplicated). */
  created: boolean;
  tenantId: string;
}

export function assertDevelopmentOnly(env: string): void {
  if (env === 'production') {
    throw new Error('The development seed must never run in production.');
  }
}

/**
 * Creates (or completes) the development clinic: an active owner, a clinic
 * admin, a doctor and a receptionist, a second branch, and a platform admin
 * with no clinic (for the /admin screens). A second clinic with its own owner
 * is added too, plus one account that works in both (clinic admin in the
 * first, doctor in the second) so the clinic picker and switcher can be tried.
 * Safe to run repeatedly: every step
 * checks before it creates, the known passwords are re-applied, and a seeded
 * staff member who was suspended, removed or given other roles is put back.
 */
export async function seedDev(
  app: INestApplicationContext,
): Promise<SeedResult> {
  assertDevelopmentOnly(
    app.get<ConfigType<typeof appConfig>>(appConfig.KEY).env,
  );
  const prisma = app.get(PrismaService);
  const onboarding = app.get(TenantOnboardingService);
  const passwordHash = await app.get(PasswordHasher).hash(DEV_SEED.password);
  const now = new Date();

  const { tenantId, created } = await ensureClinic({
    prisma,
    onboarding,
    passwordHash,
    now,
    clinic: {
      name: DEV_SEED.clinicName,
      slug: DEV_SEED.clinicSlug,
      ownerEmail: DEV_SEED.ownerEmail,
      ownerFullName: DEV_SEED.ownerFullName,
    },
  });

  for (const staffMember of [
    {
      email: DEV_SEED.clinicAdminEmail,
      fullName: DEV_SEED.clinicAdminFullName,
      roleKey: 'clinic_admin',
    },
    {
      email: DEV_SEED.doctorEmail,
      fullName: DEV_SEED.doctorFullName,
      roleKey: 'doctor',
    },
    {
      email: DEV_SEED.receptionistEmail,
      fullName: DEV_SEED.receptionistFullName,
      roleKey: 'receptionist',
    },
  ]) {
    await ensureActiveStaffMember(prisma, {
      ...staffMember,
      tenantId,
      passwordHash,
      now,
    });
  }

  await prisma.user.upsert({
    where: { email: DEV_SEED.platformAdminEmail },
    update: {
      status: 'active',
      platformRole: 'platform_admin',
      passwordHash,
      passwordChangedAt: now,
    },
    create: {
      email: DEV_SEED.platformAdminEmail,
      fullName: DEV_SEED.platformAdminFullName,
      status: 'active',
      platformRole: 'platform_admin',
      passwordHash,
      passwordChangedAt: now,
      emailVerifiedAt: now,
    },
  });

  const branch = await prisma.branch.findUnique({
    where: { tenantId_name: { tenantId, name: DEV_SEED.secondBranchName } },
    select: { id: true },
  });
  if (!branch) {
    await prisma.branch.create({
      data: { tenantId, name: DEV_SEED.secondBranchName, city: 'Quezon City' },
    });
  }

  const second = await ensureClinic({
    prisma,
    onboarding,
    passwordHash,
    now,
    clinic: {
      name: DEV_SEED.secondClinicName,
      slug: DEV_SEED.secondClinicSlug,
      ownerEmail: DEV_SEED.secondClinicOwnerEmail,
      ownerFullName: DEV_SEED.secondClinicOwnerFullName,
    },
  });
  for (const membership of [
    { tenantId, roleKey: 'clinic_admin' },
    { tenantId: second.tenantId, roleKey: 'doctor' },
  ]) {
    await ensureActiveStaffMember(prisma, {
      ...membership,
      email: DEV_SEED.multiClinicEmail,
      fullName: DEV_SEED.multiClinicFullName,
      passwordHash,
      now,
    });
  }

  await ensureSamplePatients(app, {
    tenantId,
    registeringEmail: DEV_SEED.ownerEmail,
    patients: DEV_SEED_PATIENTS.sunrise,
  });
  await ensureSamplePatients(app, {
    tenantId: second.tenantId,
    registeringEmail: DEV_SEED.secondClinicOwnerEmail,
    patients: DEV_SEED_PATIENTS.lakeside,
  });

  await ensureSampleServices(app, {
    tenantId,
    actingEmail: DEV_SEED.ownerEmail,
    services: DEV_SEED_SERVICES.sunrise,
  });
  await ensureSampleServices(app, {
    tenantId: second.tenantId,
    actingEmail: DEV_SEED.secondClinicOwnerEmail,
    services: DEV_SEED_SERVICES.lakeside,
  });

  await ensureSamplePractitioner(app, {
    tenantId,
    actingEmail: DEV_SEED.ownerEmail,
    practitionerEmail: DEV_SEED.doctorEmail,
    profile: {
      displayName: 'Dr. Dan Doctor, MD',
      specialization: 'Family Medicine',
      prcLicenseNumber: '0000001',
      ptrNumber: 'PTR-DEV-1',
    },
    week: [
      ...officeHours('Main', WEEKDAYS_MONDAY_TO_FRIDAY),
      {
        branchName: DEV_SEED.secondBranchName,
        weekday: 6,
        startsAt: '09:00',
        endsAt: '12:00',
      },
    ],
  });
  await ensureSamplePractitioner(app, {
    tenantId: second.tenantId,
    actingEmail: DEV_SEED.secondClinicOwnerEmail,
    practitionerEmail: DEV_SEED.multiClinicEmail,
    profile: {
      displayName: 'Dr. Maya Multi, MD',
      specialization: 'Pediatrics',
    },
    week: officeHours('Main', [1, 3, 5]),
  });

  return { created, tenantId };
}

/** Runs `action` as a member of the clinic, inside a request context like an HTTP request would have. */
async function runAsMember<T>(
  prisma: PrismaService,
  { tenantId, email }: { tenantId: string; email: string },
  action: () => Promise<T>,
): Promise<T> {
  const member = await prisma.tenantMembership.findFirstOrThrow({
    where: { tenantId, user: { email } },
    select: { id: true, userId: true },
  });
  return RequestContext.run(
    { tenantId, userId: member.userId, membershipId: member.id },
    action,
  );
}

/**
 * Adds the sample services whose name the clinic does not have yet, so a
 * price changed by hand stays.
 */
async function ensureSampleServices(
  app: INestApplicationContext,
  {
    tenantId,
    actingEmail,
    services,
  }: { tenantId: string; actingEmail: string; services: SampleService[] },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const catalog = app.get(ServiceCatalogService);
  await runAsMember(prisma, { tenantId, email: actingEmail }, async () => {
    for (const { isActive, ...service } of services) {
      const exists = await prisma.service.findFirst({
        where: {
          tenantId,
          name: { equals: service.name, mode: 'insensitive' },
        },
        select: { id: true },
      });
      if (exists) continue;
      const created = await catalog.createService(service);
      if (isActive === false) {
        await catalog.updateService({
          serviceId: created.id,
          dto: { isActive },
        });
      }
    }
  });
}

/**
 * A practitioner profile with a weekly schedule for a seeded doctor. Only
 * created when the member has no profile, so a schedule changed by hand stays.
 */
async function ensureSamplePractitioner(
  app: INestApplicationContext,
  {
    tenantId,
    actingEmail,
    practitionerEmail,
    profile,
    week,
  }: {
    tenantId: string;
    actingEmail: string;
    practitionerEmail: string;
    profile: Omit<CreatePractitionerProfileDto, 'membershipId'>;
    week: {
      branchName: string;
      weekday: number;
      startsAt: string;
      endsAt: string;
    }[];
  },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const practitioner = await prisma.tenantMembership.findFirstOrThrow({
    where: { tenantId, user: { email: practitionerEmail } },
    select: { id: true, practitionerProfile: { select: { id: true } } },
  });
  if (practitioner.practitionerProfile) return;
  const branches = await prisma.branch.findMany({
    where: { tenantId },
    select: { id: true, name: true },
  });
  const branchIdByName = new Map(branches.map((b) => [b.name, b.id]));
  await runAsMember(prisma, { tenantId, email: actingEmail }, async () => {
    const created = await app
      .get(PractitionerProfilesService)
      .createPractitionerProfile({
        ...profile,
        membershipId: practitioner.id,
      });
    await app.get(PractitionerSchedulesService).replaceSchedule({
      profileId: created.id,
      dto: {
        blocks: week.map(({ branchName, ...block }) => ({
          ...block,
          branchId: branchIdByName.get(branchName)!,
        })),
      },
    });
  });
}

/**
 * Registers the sample patients that do not exist yet (recognised by e-mail,
 * archived ones included), as the clinic's owner, inside a request context
 * like an HTTP request would have. Running it again changes nothing.
 */
async function ensureSamplePatients(
  app: INestApplicationContext,
  {
    tenantId,
    registeringEmail,
    patients,
  }: { tenantId: string; registeringEmail: string; patients: SamplePatient[] },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const registration = app.get(PatientRegistrationService);
  const records = app.get(PatientRecordsService);
  await runAsMember(prisma, { tenantId, email: registeringEmail }, async () => {
    for (const { archived, ...patient } of patients) {
      const exists = await prisma.patient.findFirst({
        where: { tenantId, email: patient.email },
        select: { id: true },
      });
      if (exists) continue;
      const registered = await registration.registerPatient(patient);
      if (archived) {
        await records.archivePatient({
          patientId: registered.id,
          dto: {
            version: registered.version,
            reason: 'Moved to another clinic',
          },
        });
      }
    }
  });
}

/**
 * The clinic, onboarded when it does not exist yet, with its owner activated
 * directly (the emailed setup link is not needed) and the known password set.
 */
async function ensureClinic({
  prisma,
  onboarding,
  passwordHash,
  now,
  clinic,
}: {
  prisma: PrismaService;
  onboarding: TenantOnboardingService;
  passwordHash: string;
  now: Date;
  clinic: {
    name: string;
    slug: string;
    ownerEmail: string;
    ownerFullName: string;
  };
}): Promise<{ tenantId: string; created: boolean }> {
  const existing = await prisma.tenant.findUnique({
    where: { slug: clinic.slug },
    select: { id: true },
  });
  const onboarded = existing
    ? undefined
    : await onboarding.onboard(clinic, { userId: null });
  const owner = await prisma.user.update({
    where: { email: clinic.ownerEmail },
    data: {
      status: 'active',
      passwordHash,
      passwordChangedAt: now,
      emailVerifiedAt: now,
    },
    select: { id: true },
  });
  await prisma.userToken.updateMany({
    where: { userId: owner.id, type: 'account_setup', usedAt: null },
    data: { usedAt: now },
  });
  return {
    tenantId: (existing?.id ?? onboarded?.tenantId)!,
    created: !existing,
  };
}

/**
 * An active account with an active membership holding exactly `roleKey`.
 * Creates what is missing and restores what an earlier session changed.
 */
async function ensureActiveStaffMember(
  prisma: PrismaService,
  staffMember: {
    tenantId: string;
    email: string;
    fullName: string;
    roleKey: string;
    passwordHash: string;
    now: Date;
  },
): Promise<void> {
  const { tenantId, email, fullName, roleKey, passwordHash, now } = staffMember;
  const user = await prisma.user.upsert({
    where: { email },
    update: { status: 'active', passwordHash, passwordChangedAt: now },
    create: {
      email,
      fullName,
      status: 'active',
      passwordHash,
      passwordChangedAt: now,
      emailVerifiedAt: now,
    },
    select: { id: true },
  });
  const seededRole = await prisma.role.findUniqueOrThrow({
    where: { tenantId_key: { tenantId, key: roleKey } },
    select: { id: true },
  });
  const membership = await prisma.tenantMembership.upsert({
    where: { tenantId_userId: { tenantId, userId: user.id } },
    update: { status: 'active', removedAt: null },
    create: { tenantId, userId: user.id, status: 'active', joinedAt: now },
    select: { id: true, roles: { select: { roleId: true } } },
  });
  const holdsOnlySeededRole =
    membership.roles.length === 1 &&
    membership.roles[0]!.roleId === seededRole.id;
  if (!holdsOnlySeededRole) {
    await prisma.$transaction([
      prisma.membershipRole.deleteMany({
        where: { membershipId: membership.id },
      }),
      prisma.membershipRole.create({
        data: { tenantId, membershipId: membership.id, roleId: seededRole.id },
      }),
    ]);
  }
}
