import type { INestApplicationContext } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { TZDate } from '@date-fns/tz';
import { appConfig } from '../config/configuration.js';
import { RequestContext } from '../context/request-context.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantPrismaService } from '../prisma/tenant-prisma.service.js';
import { Clock } from '../common/security/clock.js';
import {
  getBranchDate,
  getBranchDayInterval,
} from '../common/time/branch-day.js';
import { AuditService } from '../modules/audit/audit.service.js';
import { AppointmentBookingService } from '../modules/appointments/booking/appointment-booking.service.js';
import { SLOT_HOLDING_APPOINTMENT_FILTER } from '../modules/appointments/lifecycle/appointment.policy.js';
import { AppointmentTransitionsService } from '../modules/appointments/lifecycle/appointment-transitions.service.js';
import { EncounterDiagnosesService } from '../modules/encounters/diagnoses/encounter-diagnoses.service.js';
import { EncounterPrescriptionService } from '../modules/encounters/prescriptions/encounter-prescription.service.js';
import { PrescriptionShareLinkService } from '../modules/encounters/prescriptions/sharing/prescription-share-link.service.js';
import type { SavePrescriptionTemplateDto } from '../modules/practitioners/dto/prescription-template.dto.js';
import { PrescriptionTemplateService } from '../modules/practitioners/prescription-templates/prescription-template.service.js';
import { PractitionerSignatureService } from '../modules/practitioners/signatures/practitioner-signature.service.js';
import { createSampleSignaturePng } from './sample-signature-png.js';
import { EncounterDraftingService } from '../modules/encounters/drafting/encounter-drafting.service.js';
import { EncounterAmendmentsService } from '../modules/encounters/lifecycle/encounter-amendments.service.js';
import { EncounterSigningService } from '../modules/encounters/lifecycle/encounter-signing.service.js';
import { EncounterStartService } from '../modules/encounters/starting/encounter-start.service.js';
import { EncounterVitalSignsService } from '../modules/encounters/vital-signs/encounter-vital-signs.service.js';
import type { CreatePatientDto } from '../modules/patients/dto/patient.dto.js';
import type { CreatePractitionerProfileDto } from '../modules/practitioners/dto/practitioner.dto.js';
import type {
  CreateServiceDto,
  UpdateServiceDto,
} from '../modules/service-catalog/dto/service.dto.js';
import { ServiceCatalogService } from '../modules/service-catalog/services.service.js';
import { PatientAllergiesService } from '../modules/clinical-summary/allergies/patient-allergies.service.js';
import { PatientConditionsService } from '../modules/clinical-summary/conditions/patient-conditions.service.js';
import type { RecordAllergyDto } from '../modules/clinical-summary/dto/allergy.dto.js';
import type { RecordConditionDto } from '../modules/clinical-summary/dto/condition.dto.js';
import type { RecordHistoryEntryDto } from '../modules/clinical-summary/dto/history-entry.dto.js';
import type { RecordMedicationDto } from '../modules/clinical-summary/dto/medication.dto.js';
import { PatientHistoryEntriesService } from '../modules/clinical-summary/history/patient-history-entries.service.js';
import { PatientMedicationsService } from '../modules/clinical-summary/medications/patient-medications.service.js';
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
  nurseEmail: 'nurse@sunrise.test',
  nurseFullName: 'Nina Nurse',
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

interface SampleAppointment {
  /** 0 = today in the branch's zone, 1 = tomorrow. */
  daysAhead: 0 | 1;
  patientEmail: string;
  /** `HH:mm` in the branch's zone; absent for the walk-in. */
  startsAt?: string;
  minutes?: number;
  serviceName?: string;
  reason?: string;
  outcome?: 'checked_in' | 'cancelled';
}

/**
 * A front desk's day (sub-phase 5.3): booked, checked in, cancelled and a
 * walk-in today, plus one visit tomorrow. The walk-in marks a day as seeded.
 */
const DEV_SEED_APPOINTMENTS: {
  sunrise: SampleAppointment[];
  lakeside: SampleAppointment[];
} = {
  sunrise: [
    {
      daysAhead: 0,
      patientEmail: 'juan.delacruz@patients.test',
      startsAt: '09:00',
      reason: 'Annual check-up',
    },
    {
      daysAhead: 0,
      patientEmail: 'maria.santos@patients.test',
      startsAt: '09:30',
    },
    {
      daysAhead: 0,
      patientEmail: 'jose.pena@patients.test',
      startsAt: '10:30',
      minutes: 15,
      serviceName: 'Follow-up',
      reason: 'Follow-up on lab results',
    },
    {
      daysAhead: 0,
      patientEmail: 'angela.reyes@patients.test',
      startsAt: '11:00',
      outcome: 'checked_in',
    },
    {
      daysAhead: 0,
      patientEmail: 'pedro.bautista@patients.test',
      startsAt: '11:30',
      outcome: 'cancelled',
    },
    { daysAhead: 0, patientEmail: 'lourdes.navarro@patients.test' },
    {
      daysAhead: 1,
      patientEmail: 'maria.theresa.santos@patients.test',
      startsAt: '14:00',
    },
  ],
  lakeside: [
    {
      daysAhead: 0,
      patientEmail: 'liza.mendoza@patients.test',
      startsAt: '10:00',
    },
  ],
};

/** When the seeded desk "opens": every sample time of the day is still ahead. */
const SEED_DESK_OPENING_TIME = '08:45';
const DEFAULT_SAMPLE_APPOINTMENT_MINUTES = 30;

const WEEKDAYS_MONDAY_TO_FRIDAY = [1, 2, 3, 4, 5];

/** Office hours on the given weekdays, with a lunch break. */
const officeHours = (branchName: string, weekdays: number[]) =>
  weekdays.flatMap((weekday) => [
    { branchName, weekday, startsAt: '09:00', endsAt: '12:00' },
    { branchName, weekday, startsAt: '13:00', endsAt: '17:00' },
  ]);

/** A patient's clinical summary (plans/04-clinical-history §12), keyed by the sample patient's email. */
interface SampleClinicalSummary {
  patientEmail: string;
  confirmNoKnownAllergies?: boolean;
  allergies?: RecordAllergyDto[];
  conditions?: (RecordConditionDto & { resolvedOn?: string })[];
  medications?: (RecordMedicationDto & {
    stoppedOn?: string;
    enteredInErrorReason?: string;
  })[];
  history?: RecordHistoryEntryDto[];
}

/** Sunrise only; Maria Theresa Santos keeps none, to show `not_assessed`. */
const DEV_SEED_CLINICAL_SUMMARIES: SampleClinicalSummary[] = [
  {
    patientEmail: 'pedro.bautista@patients.test',
    allergies: [
      {
        substance: 'Sulfonamides',
        category: 'medication',
        reaction: 'Itchy rash',
        severity: 'moderate',
        onset: '2005',
      },
    ],
    conditions: [
      {
        description: 'Type 2 diabetes mellitus',
        icd10Code: 'E11.9',
        onset: '2015',
      },
      {
        description: 'Essential hypertension',
        icd10Code: 'I10',
        onset: '2017',
      },
      {
        description: 'Community-acquired pneumonia',
        icd10Code: 'J18.9',
        onset: '2021-02',
        resolvedOn: '2021-03',
      },
    ],
    medications: [
      {
        genericName: 'Metformin',
        strength: '500 mg',
        instructions: 'One tablet twice a day with meals',
        startedOn: '2015',
      },
      {
        genericName: 'Losartan',
        strength: '50 mg',
        instructions: 'One tablet once a day',
        startedOn: '2017',
      },
      {
        genericName: 'Amoxicillin',
        strength: '500 mg',
        instructions: 'One capsule three times a day',
        startedOn: '2021-02-10',
        stoppedOn: '2021-02-17',
      },
    ],
    history: [
      { category: 'surgery', description: 'Appendectomy', occurredOn: '1998' },
      {
        category: 'family',
        description: 'Type 2 diabetes mellitus',
        relative: 'Father',
      },
      { category: 'social', description: 'Former smoker, quit in 2010' },
    ],
  },
  {
    patientEmail: 'maria.santos@patients.test',
    allergies: [
      {
        substance: 'Penicillin',
        category: 'medication',
        reaction: 'Anaphylaxis',
        severity: 'severe',
        onset: '2012',
      },
    ],
    conditions: [
      { description: 'Asthma', icd10Code: 'J45.909', onset: '2000' },
    ],
  },
  {
    patientEmail: 'lourdes.navarro@patients.test',
    conditions: [
      {
        description: 'Primary osteoarthritis of both knees',
        icd10Code: 'M17.0',
        onset: '2019',
      },
      { description: 'Hypothyroidism', icd10Code: 'E03.9', onset: '2016-06' },
    ],
    medications: [
      {
        genericName: 'Levothyroxine',
        strength: '50 mcg',
        instructions: 'One tablet every morning before breakfast',
        startedOn: '2016-06',
      },
      {
        genericName: 'Celecoxib',
        strength: '200 mg',
        instructions: 'One capsule once a day as needed for knee pain',
        startedOn: '2020',
      },
      {
        genericName: 'Ibuprofen',
        strength: '400 mg',
        enteredInErrorReason: 'Recorded for the wrong patient',
      },
    ],
    history: [
      {
        category: 'hospitalisation',
        description: 'Admitted for dengue fever, 4 days',
        occurredOn: '2019-08',
      },
    ],
  },
  {
    patientEmail: 'angela.reyes@patients.test',
    confirmNoKnownAllergies: true,
  },
];

export interface SeedResult {
  /** False when the clinic already existed (nothing duplicated). */
  created: boolean;
  tenantId: string;
  /** The share link of Sunrise's issued `RX-000001` (5.5d-3); null when there is no issued prescription. */
  prescriptionShareUrl: string | null;
}

export function assertDevelopmentOnly(env: string): void {
  if (env === 'production') {
    throw new Error('The development seed must never run in production.');
  }
}

/**
 * Creates (or completes) the development clinic: an active owner, a clinic
 * admin, a doctor, a nurse and a receptionist, a second branch, and a platform admin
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
    {
      email: DEV_SEED.nurseEmail,
      fullName: DEV_SEED.nurseFullName,
      roleKey: 'nurse',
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

  await ensureSamplePrescriptionTemplate(app, {
    tenantId,
    actingEmail: DEV_SEED.ownerEmail,
    practitionerEmail: DEV_SEED.doctorEmail,
    template: {
      headerLines: ['Diplomate, Philippine Academy of Family Physicians'],
      footerNote: 'Please bring this prescription on your next visit.',
      showClinicHours: true,
      embedSignature: true,
      paperSize: 'half_letter',
    },
  });

  await ensureSampleSignature(app, {
    tenantId,
    practitionerEmail: DEV_SEED.doctorEmail,
  });

  await ensureSampleAppointments(app, {
    tenantId,
    actingEmail: DEV_SEED.receptionistEmail,
    practitionerEmail: DEV_SEED.doctorEmail,
    appointments: DEV_SEED_APPOINTMENTS.sunrise,
  });
  await ensureSampleAppointments(app, {
    tenantId: second.tenantId,
    actingEmail: DEV_SEED.secondClinicOwnerEmail,
    practitionerEmail: DEV_SEED.multiClinicEmail,
    appointments: DEV_SEED_APPOINTMENTS.lakeside,
  });

  await ensureSampleEncounters(app, {
    tenantId,
    nurseEmail: DEV_SEED.nurseEmail,
    doctorEmail: DEV_SEED.doctorEmail,
  });

  await ensureSampleClinicalSummaries(app, {
    tenantId,
    doctorEmail: DEV_SEED.doctorEmail,
    summaries: DEV_SEED_CLINICAL_SUMMARIES,
  });

  const prescriptionShareUrl = await ensureSampleShareLink(app, {
    tenantId,
    doctorEmail: DEV_SEED.doctorEmail,
  });

  return { created, tenantId, prescriptionShareUrl };
}

/**
 * Gives the clinic's first issued prescription a share link (5.5d-3), as the
 * doctor, through the real service, which answers the active link when there
 * is one: running again makes no new link while it is valid.
 */
async function ensureSampleShareLink(
  app: INestApplicationContext,
  { tenantId, doctorEmail }: { tenantId: string; doctorEmail: string },
): Promise<string | null> {
  const prisma = app.get(PrismaService);
  const issuedPrescription = await prisma.prescription.findFirst({
    where: { tenantId, prescriptionNumber: 'RX-000001' },
    select: { encounterId: true },
  });
  if (!issuedPrescription) return null;
  const shareLink = await runAsMember(
    prisma,
    { tenantId, email: doctorEmail },
    () =>
      app
        .get(PrescriptionShareLinkService)
        .createShareLink(issuedPrescription.encounterId),
  );
  return shareLink.url;
}

/**
 * Runs `action` as a member of the clinic, inside a request context like an
 * HTTP request would have (with the member's permissions, which some services
 * read for field-level rules).
 */
async function runAsMember<T>(
  prisma: PrismaService,
  { tenantId, email }: { tenantId: string; email: string },
  action: () => Promise<T>,
): Promise<T> {
  const member = await prisma.tenantMembership.findFirstOrThrow({
    where: { tenantId, user: { email } },
    select: {
      id: true,
      userId: true,
      roles: {
        select: {
          role: {
            select: {
              permissions: {
                select: { permission: { select: { key: true } } },
              },
            },
          },
        },
      },
    },
  });
  const permissions = new Set(
    member.roles.flatMap(({ role }) =>
      role.permissions.map(({ permission }) => permission.key),
    ),
  );
  return RequestContext.run(
    { tenantId, userId: member.userId, membershipId: member.id, permissions },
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
/**
 * Gives a practitioner a prescription template (plans/04-prescriptions 5.5b)
 * when they have none yet, through the real service, as a member who manages
 * practitioners. Running it again changes nothing.
 */
async function ensureSamplePrescriptionTemplate(
  app: INestApplicationContext,
  {
    tenantId,
    actingEmail,
    practitionerEmail,
    template,
  }: {
    tenantId: string;
    actingEmail: string;
    practitionerEmail: string;
    template: Omit<SavePrescriptionTemplateDto, 'version'>;
  },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const profile = await prisma.practitionerProfile.findFirstOrThrow({
    where: { tenantId, membership: { user: { email: practitionerEmail } } },
    select: { id: true, prescriptionTemplate: { select: { id: true } } },
  });
  if (profile.prescriptionTemplate) return;
  await runAsMember(prisma, { tenantId, email: actingEmail }, () =>
    app.get(PrescriptionTemplateService).savePrescriptionTemplate({
      profileId: profile.id,
      dto: { ...template, version: 0 },
    }),
  );
}

/**
 * Stores a sample signature for a practitioner who has none (plans/04-
 * prescriptions 5.5c), as the practitioner, through the real service and the
 * known password. The image is a generated scribble, plainly no one's
 * signature. Running it again changes nothing.
 */
async function ensureSampleSignature(
  app: INestApplicationContext,
  {
    tenantId,
    practitionerEmail,
  }: { tenantId: string; practitionerEmail: string },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const profile = await prisma.practitionerProfile.findFirstOrThrow({
    where: { tenantId, membership: { user: { email: practitionerEmail } } },
    select: {
      id: true,
      signatures: { where: { retiredAt: null }, select: { id: true } },
    },
  });
  if (profile.signatures.length > 0) return;
  const sampleSignaturePng = createSampleSignaturePng({
    widthPx: 480,
    heightPx: 140,
  });
  await runAsMember(prisma, { tenantId, email: practitionerEmail }, () =>
    app.get(PractitionerSignatureService).replaceSignature({
      profileId: profile.id,
      dto: {
        imageBase64: sampleSignaturePng.toString('base64'),
        currentPassword: DEV_SEED.password,
      },
    }),
  );
}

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
 * Books the sample appointments at the "Main" branch for the days that have
 * none yet, so running again on the same day adds nothing. The real services
 * run with a clock set to this morning: otherwise a seed run in the afternoon
 * would refuse the morning's bookings as already past.
 */
async function ensureSampleAppointments(
  app: INestApplicationContext,
  {
    tenantId,
    actingEmail,
    practitionerEmail,
    appointments,
  }: {
    tenantId: string;
    actingEmail: string;
    practitionerEmail: string;
    appointments: SampleAppointment[];
  },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const branch = await prisma.branch.findUniqueOrThrow({
    where: { tenantId_name: { tenantId, name: 'Main' } },
    select: {
      id: true,
      timezone: true,
      tenant: { select: { timezone: true } },
    },
  });
  const timeZone = branch.timezone ?? branch.tenant.timezone;
  const practitioner = await prisma.tenantMembership.findFirstOrThrow({
    where: { tenantId, user: { email: practitionerEmail } },
    select: { id: true },
  });

  const now = new Date();
  const todayParts = getBranchDate({ instant: now, timeZone })
    .split('-')
    .map(Number) as [number, number, number];
  const getSeedInstant = (daysAhead: number, clockTime: string) => {
    const [year, month, day] = todayParts;
    const [hours, minutes] = clockTime.split(':').map(Number) as [
      number,
      number,
    ];
    return new Date(
      new TZDate(
        year,
        month - 1,
        day + daysAhead,
        hours,
        minutes,
        0,
        timeZone,
      ).getTime(),
    );
  };
  const deskOpensAt = getSeedInstant(0, SEED_DESK_OPENING_TIME);
  const seedClock: Clock = { now: () => new Date(deskOpensAt) };
  const deskServiceDependencies = [
    app.get(TenantPrismaService),
    app.get(RequestContext),
    app.get(AuditService),
    seedClock,
  ] as const;
  const booking = new AppointmentBookingService(...deskServiceDependencies);
  const transitions = new AppointmentTransitionsService(
    ...deskServiceDependencies,
  );

  await runAsMember(prisma, { tenantId, email: actingEmail }, async () => {
    for (const daysAhead of [0, 1]) {
      const day = getBranchDayInterval({
        date: getBranchDate({
          instant: getSeedInstant(daysAhead, '12:00'),
          timeZone,
        }),
        timeZone,
      });
      const alreadySeeded = await prisma.appointment.findFirst({
        where: {
          tenantId,
          practitionerMembershipId: practitioner.id,
          startsAt: { gte: day.startsAt, lt: day.endsAt },
          // Today also holds yesterday's "tomorrow" visit; its walk-in tells them apart.
          ...(daysAhead === 0 && { kind: 'walk_in' as const }),
        },
        select: { id: true },
      });
      if (alreadySeeded) continue;

      for (const sample of appointments.filter(
        (candidate) => candidate.daysAhead === daysAhead,
      )) {
        const startsAt = sample.startsAt
          ? getSeedInstant(daysAhead, sample.startsAt)
          : undefined;
        const endsAt =
          startsAt &&
          new Date(
            startsAt.getTime() +
              (sample.minutes ?? DEFAULT_SAMPLE_APPOINTMENT_MINUTES) * 60_000,
          );
        if (startsAt && endsAt) {
          // A visit booked by hand keeps its slot.
          const takenSlot = await prisma.appointment.findFirst({
            where: {
              tenantId,
              ...SLOT_HOLDING_APPOINTMENT_FILTER,
              practitionerMembershipId: practitioner.id,
              startsAt: { lt: endsAt },
              endsAt: { gt: startsAt },
            },
            select: { id: true },
          });
          if (takenSlot) continue;
        }
        const patient = await prisma.patient.findFirstOrThrow({
          where: { tenantId, email: sample.patientEmail },
          select: { id: true, archivedAt: true },
        });
        if (patient.archivedAt) continue;
        const service =
          sample.serviceName &&
          (await prisma.service.findFirst({
            where: { tenantId, name: sample.serviceName, isActive: true },
            select: { id: true },
          }));
        const appointment = await booking.bookAppointment({
          kind: startsAt ? 'scheduled' : 'walk_in',
          branchId: branch.id,
          patientId: patient.id,
          practitionerMembershipId: practitioner.id,
          serviceId: service ? service.id : undefined,
          startsAt: startsAt?.toISOString(),
          endsAt: endsAt?.toISOString(),
          reason: sample.reason,
        });
        const dto = { version: appointment.version };
        if (sample.outcome === 'checked_in') {
          await transitions.checkInAppointment({
            appointmentId: appointment.id,
            dto,
          });
        } else if (sample.outcome === 'cancelled') {
          await transitions.cancelAppointment({
            appointmentId: appointment.id,
            dto: { ...dto, reason: 'The patient called to cancel' },
          });
        }
      }
    }
  });
}

/**
 * A consultation day (sub-phase 5.4) at Sunrise's main branch: the nurse's
 * intake for today's walk-in, left as a draft, and a signed, amended
 * consultation for today's checked-in appointment (which completes it). Only
 * when today's walk-in has no consultation yet, so running again the same day
 * adds nothing. The texts are invented.
 */
async function ensureSampleEncounters(
  app: INestApplicationContext,
  {
    tenantId,
    nurseEmail,
    doctorEmail,
  }: { tenantId: string; nurseEmail: string; doctorEmail: string },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const branch = await prisma.branch.findUniqueOrThrow({
    where: { tenantId_name: { tenantId, name: 'Main' } },
    select: {
      id: true,
      timezone: true,
      tenant: { select: { timezone: true } },
    },
  });
  const timeZone = branch.timezone ?? branch.tenant.timezone;
  const today = getBranchDayInterval({
    date: getBranchDate({ instant: new Date(), timeZone }),
    timeZone,
  });
  const doctor = await prisma.tenantMembership.findFirstOrThrow({
    where: { tenantId, user: { email: doctorEmail } },
    select: { id: true },
  });
  const todaysVisit = (kind: 'walk_in' | 'scheduled') =>
    prisma.appointment.findFirst({
      where: {
        tenantId,
        branchId: branch.id,
        practitionerMembershipId: doctor.id,
        kind,
        status: 'checked_in',
        startsAt: { gte: today.startsAt, lt: today.endsAt },
      },
      select: {
        id: true,
        patientId: true,
        encounters: { select: { id: true } },
      },
    });
  const walkIn = await todaysVisit('walk_in');
  if (!walkIn || walkIn.encounters.length > 0) return;
  const checkedIn = await todaysVisit('scheduled');

  const starting = app.get(EncounterStartService);
  const drafting = app.get(EncounterDraftingService);
  const vitalSigns = app.get(EncounterVitalSignsService);
  const startFor = (visit: { id: string; patientId: string }) =>
    starting.startEncounter({
      patientId: visit.patientId,
      branchId: branch.id,
      practitionerMembershipId: doctor.id,
      appointmentId: visit.id,
    });

  const intakes = await runAsMember(
    prisma,
    { tenantId, email: nurseEmail },
    async () => {
      const walkInEncounter = await startFor(walkIn);
      const withComplaint = await drafting.saveEncounterDraft({
        encounterId: walkInEncounter.id,
        dto: {
          version: walkInEncounter.version,
          chiefComplaint: 'Fever and sore throat since yesterday',
        },
      });
      await vitalSigns.recordVitalSigns({
        encounterId: withComplaint.id,
        dto: {
          temperatureC: 38.4,
          heartRateBpm: 96,
          systolicMmhg: 118,
          diastolicMmhg: 76,
        },
      });
      if (!checkedIn || checkedIn.encounters.length > 0) return undefined;
      const consultation = await startFor(checkedIn);
      const withIntake = await drafting.saveEncounterDraft({
        encounterId: consultation.id,
        dto: {
          version: consultation.version,
          chiefComplaint: 'Cough for one week',
        },
      });
      return vitalSigns.recordVitalSigns({
        encounterId: withIntake.id,
        dto: { temperatureC: 37.1, weightKg: 18.5, heightCm: 112 },
      });
    },
  );
  if (!intakes) return;

  await runAsMember(prisma, { tenantId, email: doctorEmail }, async () => {
    const diagnoses = app.get(EncounterDiagnosesService);
    const noted = await drafting.saveEncounterDraft({
      encounterId: intakes.id,
      dto: {
        version: intakes.version,
        subjective: 'Dry cough for one week, worse at night. No fever at home.',
        objective: 'Alert, not in distress. Clear breath sounds, no wheezing.',
        assessment: 'Acute upper respiratory infection.',
        plan: 'Fluids, rest, honey for the cough. Return if fever or difficulty breathing.',
      },
    });
    await diagnoses.addDiagnosis({
      encounterId: noted.id,
      dto: {
        description: 'Acute upper respiratory infection',
        icd10Code: 'J06.9',
        isPrimary: true,
      },
    });
    const diagnosed = await diagnoses.addDiagnosis({
      encounterId: noted.id,
      dto: { description: 'Allergic rhinitis, to be ruled out' },
    });
    const prescriptions = app.get(EncounterPrescriptionService);
    const prescribed = await prescriptions.savePrescription({
      encounterId: diagnosed.id,
      dto: {
        items: [
          {
            genericName: 'Paracetamol',
            brandName: 'Tempra',
            strength: '250 mg/5 mL',
            dosageForm: 'syrup',
            quantity: '1 bottle (60 mL)',
            instructions: '7.5 mL every 4 hours as needed for fever',
            duration: '3 days',
          },
          {
            genericName: 'Cetirizine',
            strength: '5 mg/5 mL',
            dosageForm: 'syrup',
            quantity: '1 bottle (60 mL)',
            instructions: '2.5 mL once a day at bedtime',
            duration: '7 days',
          },
        ],
        notes: 'Return if the fever lasts more than 3 days.',
      },
    });
    await app.get(EncounterSigningService).signEncounter({
      encounterId: prescribed.id,
      dto: { version: prescribed.version },
    });
    // The nurse's walk-in draft gets a prescription the doctor has started.
    const walkInDraft = await prisma.encounter.findFirstOrThrow({
      where: { tenantId, appointmentId: walkIn.id },
      select: { id: true },
    });
    await prescriptions.savePrescription({
      encounterId: walkInDraft.id,
      dto: {
        items: [
          {
            genericName: 'Amoxicillin',
            strength: '500 mg',
            dosageForm: 'capsule',
            quantity: '#21',
            instructions: 'One capsule three times a day',
            duration: '7 days',
          },
        ],
      },
    });
    await app.get(EncounterAmendmentsService).amendEncounter({
      encounterId: diagnosed.id,
      dto: {
        text: 'The mother adds that the cough started after a cold two weeks ago.',
        reason: 'Additional history from the parent',
      },
    });
  });
}

/**
 * Registers the sample patients that do not exist yet (recognised by e-mail,
 * archived ones included), as the clinic's owner, inside a request context
 * like an HTTP request would have. Running it again changes nothing.
 */
/**
 * Each patient's clinical summary, recorded by the doctor through the real
 * services (audited). A patient who already has any entry or an allergy
 * assessment is left alone, so running again (even after the patients were
 * archived by hand) changes nothing.
 */
async function ensureSampleClinicalSummaries(
  app: INestApplicationContext,
  {
    tenantId,
    doctorEmail,
    summaries,
  }: {
    tenantId: string;
    doctorEmail: string;
    summaries: SampleClinicalSummary[];
  },
): Promise<void> {
  const prisma = app.get(PrismaService);
  const allergies = app.get(PatientAllergiesService);
  const conditions = app.get(PatientConditionsService);
  const medications = app.get(PatientMedicationsService);
  const historyEntries = app.get(PatientHistoryEntriesService);
  await runAsMember(prisma, { tenantId, email: doctorEmail }, async () => {
    for (const summary of summaries) {
      const patient = await prisma.patient.findFirst({
        where: { tenantId, email: summary.patientEmail, archivedAt: null },
        select: {
          id: true,
          allergyAssessment: { select: { id: true } },
          _count: {
            select: {
              allergies: true,
              conditions: true,
              medications: true,
              historyEntries: true,
            },
          },
        },
      });
      const hasAnySummaryData =
        patient?.allergyAssessment ||
        Object.values(patient?._count ?? {}).some(
          (entryCount) => entryCount > 0,
        );
      if (!patient || hasAnySummaryData) continue;
      const patientId = patient.id;
      if (summary.confirmNoKnownAllergies) {
        await allergies.confirmNoKnownAllergies(patientId);
      }
      for (const dto of summary.allergies ?? []) {
        await allergies.recordAllergy({ patientId, dto });
      }
      for (const { resolvedOn, ...dto } of summary.conditions ?? []) {
        const condition = await conditions.recordCondition({ patientId, dto });
        if (resolvedOn) {
          await conditions.resolveCondition({
            patientId,
            entryId: condition.id,
            dto: { resolvedOn, version: condition.version },
          });
        }
      }
      for (const {
        stoppedOn,
        enteredInErrorReason,
        ...dto
      } of summary.medications ?? []) {
        const medication = await medications.recordMedication({
          patientId,
          dto,
        });
        if (stoppedOn) {
          await medications.stopMedication({
            patientId,
            entryId: medication.id,
            dto: { stoppedOn, version: medication.version },
          });
        }
        if (enteredInErrorReason) {
          await medications.markMedicationEnteredInError({
            patientId,
            entryId: medication.id,
            dto: { reason: enteredInErrorReason, version: medication.version },
          });
        }
      }
      for (const dto of summary.history ?? []) {
        await historyEntries.recordHistoryEntry({ patientId, dto });
      }
    }
  });
}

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
