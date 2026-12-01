import { getBranchDate } from '../../../common/time/branch-day.js';
import type { PatientSex } from '../../../generated/prisma/client.js';

const PRESCRIPTION_NUMBER_PREFIX = 'RX-';
const MINIMUM_DIGITS = 6;

/** `1` becomes `RX-000001`; past six digits the number simply grows. */
export function formatPrescriptionNumber(sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new RangeError(
      'A prescription number sequence is a positive integer.',
    );
  }
  return `${PRESCRIPTION_NUMBER_PREFIX}${String(sequence).padStart(MINIMUM_DIGITS, '0')}`;
}

/** What signing has loaded about the prescriber, the place and the patient. */
export interface PrescriptionSnapshotSource {
  prescriptionNumber: string;
  issuedAt: Date;
  prescriber: {
    displayName: string;
    specialization: string | null;
    prcLicenseNumber: string | null;
    ptrNumber: string | null;
  };
  branch: {
    name: string;
    addressLine: string | null;
    city: string | null;
    province: string | null;
    timezone: string | null;
    tenant: {
      name: string;
      timezone: string;
      contactPhone: string | null;
      contactEmail: string | null;
    };
  };
  patient: {
    firstName: string;
    middleName: string | null;
    lastName: string;
    suffix: string | null;
    sex: PatientSex;
    birthDate: Date | null;
    addressLine: string | null;
    city: string | null;
    province: string | null;
  };
}

/** The columns signing writes on the prescription (plans/04-prescriptions §4). */
export interface PrescriptionSnapshotColumns {
  prescriptionNumber: string;
  issuedAt: Date;
  prescriberName: string;
  prescriberSpecialization: string | null;
  prescriberPrcLicenseNumber: string | null;
  prescriberPtrNumber: string | null;
  clinicName: string;
  branchName: string;
  branchAddress: string | null;
  clinicContactPhone: string | null;
  clinicContactEmail: string | null;
  patientFullName: string;
  patientSex: PatientSex;
  patientBirthDate: Date | null;
  patientAgeYears: number | null;
  patientAddress: string | null;
}

/** The non-blank parts, joined; `null` when nothing is left. */
function joinPresentParts(
  parts: (string | null)[],
  separator: string,
): string | null {
  const presentParts = parts
    .map((part) => part?.trim() ?? '')
    .filter((part) => part !== '');
  return presentParts.length > 0 ? presentParts.join(separator) : null;
}

/**
 * Whole years from the birth date to the issue date, both calendar dates
 * (`YYYY-MM-DD`). Someone born on 29 February turns a year older on 1 March in
 * other years.
 */
function computeAgeInYears({
  birthDate,
  onDate,
}: {
  birthDate: string;
  onDate: string;
}): number {
  const birthYear = Number(birthDate.slice(0, 4));
  const onYear = Number(onDate.slice(0, 4));
  const hasHadBirthdayThisYear = onDate.slice(5) >= birthDate.slice(5);
  return onYear - birthYear - (hasHadBirthdayThisYear ? 0 : 1);
}

/**
 * What the prescription shows, copied when the consultation is signed, so a
 * later change to the doctor's profile, the clinic, the branch or the patient
 * never changes an issued prescription. The age is counted on the issue date
 * in the branch's time zone (the clinic's when the branch has none).
 */
export function buildPrescriptionSnapshot({
  prescriptionNumber,
  issuedAt,
  prescriber,
  branch,
  patient,
}: PrescriptionSnapshotSource): PrescriptionSnapshotColumns {
  const timeZone = branch.timezone ?? branch.tenant.timezone;
  const patientBirthDateText =
    patient.birthDate?.toISOString().slice(0, 10) ?? null;
  return {
    prescriptionNumber,
    issuedAt,
    prescriberName: prescriber.displayName,
    prescriberSpecialization: prescriber.specialization,
    prescriberPrcLicenseNumber: prescriber.prcLicenseNumber,
    prescriberPtrNumber: prescriber.ptrNumber,
    clinicName: branch.tenant.name,
    branchName: branch.name,
    branchAddress: joinPresentParts(
      [branch.addressLine, branch.city, branch.province],
      ', ',
    ),
    clinicContactPhone: branch.tenant.contactPhone,
    clinicContactEmail: branch.tenant.contactEmail,
    // First name, middle name, last name and suffix are required or trimmed when saved.
    patientFullName: joinPresentParts(
      [patient.firstName, patient.middleName, patient.lastName, patient.suffix],
      ' ',
    )!,
    patientSex: patient.sex,
    patientBirthDate: patient.birthDate,
    patientAgeYears:
      patientBirthDateText === null
        ? null
        : computeAgeInYears({
            birthDate: patientBirthDateText,
            onDate: getBranchDate({ instant: issuedAt, timeZone }),
          }),
    patientAddress: joinPresentParts(
      [patient.addressLine, patient.city, patient.province],
      ', ',
    ),
  };
}
