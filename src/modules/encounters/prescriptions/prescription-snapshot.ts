import { getBranchDate } from '../../../common/time/branch-day.js';
import type {
  PatientSex,
  Prisma,
  PrescriptionPaperSize,
} from '../../../generated/prisma/client.js';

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

/**
 * What issuing and printing read about the consultation's branch, clinic and
 * patient: exactly the `branch` and `patient` of `PrescriptionDetailsSource`.
 */
export const PRESCRIPTION_PLACE_AND_PATIENT_SELECT = {
  branch: {
    select: {
      name: true,
      addressLine: true,
      city: true,
      province: true,
      contactPhone: true,
      timezone: true,
      tenant: {
        select: {
          name: true,
          timezone: true,
          contactPhone: true,
          contactEmail: true,
        },
      },
    },
  },
  patient: {
    select: {
      firstName: true,
      middleName: true,
      lastName: true,
      suffix: true,
      sex: true,
      birthDate: true,
      addressLine: true,
      city: true,
      province: true,
    },
  },
} satisfies Prisma.EncounterSelect;

/** The template part of what is printed (plans/04-prescriptions §4, 5.5b). */
export interface PrescriptionTemplateLines {
  headerLines: string[];
  footerNote: string | null;
  paperSize: PrescriptionPaperSize;
}

/** What has been loaded about the prescriber, the place and the patient. */
export interface PrescriptionDetailsSource {
  /** The moment the age is counted at: the issue time, or now for a draft. */
  onInstant: Date;
  prescriber: {
    displayName: string;
    specialization: string | null;
    prcLicenseNumber: string | null;
    ptrNumber: string | null;
  };
  template: PrescriptionTemplateLines;
  /** Already empty when the template does not show clinic hours. */
  clinicHoursLines: string[];
  branch: {
    name: string;
    addressLine: string | null;
    city: string | null;
    province: string | null;
    contactPhone: string | null;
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

/**
 * What a prescription shows besides its items, number and issue time; the
 * columns signing copies onto the prescription (plans/04-prescriptions §4).
 * `paperSize` is `null` only on a prescription issued before templates (5.5a).
 */
export interface PrescriptionDetailsColumns {
  prescriberName: string;
  prescriberSpecialization: string | null;
  prescriberPrcLicenseNumber: string | null;
  prescriberPtrNumber: string | null;
  prescriberHeaderLines: string[];
  prescriberFooterNote: string | null;
  paperSize: PrescriptionPaperSize | null;
  clinicHoursLines: string[];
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
 * What the prescription shows besides its items. Signing copies it onto the
 * prescription, so a later change to the doctor's profile or template, the
 * clinic, the branch or the patient never changes an issued prescription; a
 * draft's print preview builds it from the live data. The age is counted on
 * `onInstant`'s date in the branch's time zone (the clinic's when the branch
 * has none); the branch's phone is printed instead of the clinic's when set.
 */
export function buildPrescriptionDetails({
  onInstant,
  prescriber,
  template,
  clinicHoursLines,
  branch,
  patient,
}: PrescriptionDetailsSource): PrescriptionDetailsColumns {
  const timeZone = branch.timezone ?? branch.tenant.timezone;
  const patientBirthDateText =
    patient.birthDate?.toISOString().slice(0, 10) ?? null;
  return {
    prescriberName: prescriber.displayName,
    prescriberSpecialization: prescriber.specialization,
    prescriberPrcLicenseNumber: prescriber.prcLicenseNumber,
    prescriberPtrNumber: prescriber.ptrNumber,
    prescriberHeaderLines: template.headerLines,
    prescriberFooterNote: template.footerNote,
    paperSize: template.paperSize,
    clinicHoursLines,
    clinicName: branch.tenant.name,
    branchName: branch.name,
    branchAddress: joinPresentParts(
      [branch.addressLine, branch.city, branch.province],
      ', ',
    ),
    clinicContactPhone: branch.contactPhone ?? branch.tenant.contactPhone,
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
            onDate: getBranchDate({ instant: onInstant, timeZone }),
          }),
    patientAddress: joinPresentParts(
      [patient.addressLine, patient.city, patient.province],
      ', ',
    ),
  };
}
