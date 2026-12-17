// Seeds a development clinic so you can sign in right away.
//
//   npm run db:seed:dev          (builds first, reads .env)
//
// Uses the app's own runtime role (DATABASE_URL). Refuses to run when
// NODE_ENV=production. Safe to run repeatedly.
import { NestFactory } from '@nestjs/core';

const { AppModule } = await import('../../dist/app.module.js');
const { DEV_SEED, DEV_SEED_PATIENTS, seedDev } =
  await import('../../dist/dev/seed.js');

const app = await NestFactory.createApplicationContext(AppModule, {
  logger: ['error', 'warn'],
});
try {
  const result = await seedDev(app);
  const lines = [
    result.created
      ? 'Created the development clinic.'
      : 'The development clinic already existed (nothing duplicated).',
    '',
    `  Clinic:        ${DEV_SEED.clinicName}`,
    `  Owner:         ${DEV_SEED.ownerEmail}`,
    `  Clinic admin:  ${DEV_SEED.clinicAdminEmail}  (manages staff; not an owner)`,
    `  Doctor:        ${DEV_SEED.doctorEmail}  (writes and signs consultations and prescriptions)`,
    `  Nurse:         ${DEV_SEED.nurseEmail}  (intake and vital signs; reads consultations, writes no notes)`,
    `  Receptionist:  ${DEV_SEED.receptionistEmail}  (patients and appointments; no medical records)`,
    `  Platform admin: ${DEV_SEED.platformAdminEmail}  (/admin only, no clinic)`,
    '',
    `  Second clinic: ${DEV_SEED.secondClinicName}`,
    `  Its owner:     ${DEV_SEED.secondClinicOwnerEmail}`,
    `  Both clinics:  ${DEV_SEED.multiClinicEmail}  (clinic admin in ${DEV_SEED.clinicName}, doctor in ${DEV_SEED.secondClinicName}; picks a clinic after signing in)`,
    `  Patients:      ${DEV_SEED_PATIENTS.sunrise.length} in ${DEV_SEED.clinicName} (accents, a child with a guardian, a likely duplicate pair, one archived), ${DEV_SEED_PATIENTS.lakeside.length} in ${DEV_SEED.secondClinicName}`,
    `  Practitioners: ${DEV_SEED.doctorEmail} and, in ${DEV_SEED.secondClinicName}, ${DEV_SEED.multiClinicEmail}, each with a weekly schedule`,
    `  Also:          services in both clinics, appointments for today and tomorrow, today's consultations (a nurse's draft, a signed and amended one with an issued prescription), ${DEV_SEED.doctorEmail}'s prescription template and sample signature, clinical summaries for four Sunrise patients`,
    `  Password:      ${DEV_SEED.password}`,
    ...(result.prescriptionShareUrl
      ? [
          `  Share link:    ${result.prescriptionShareUrl}  (RX-000001, opens without signing in for 30 days)`,
        ]
      : []),
    '',
    'These accounts exist only on the database you just seeded.',
  ];
  process.stdout.write(`${lines.join('\n')}\n`);
} finally {
  await app.close();
}
