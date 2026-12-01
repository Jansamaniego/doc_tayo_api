import type {
  PatientSex,
  PrescriptionPaperSize,
} from '../../../generated/prisma/client.js';
import type { PrescriptionDetailsColumns } from './prescription-snapshot.js';

/** A prescription issued before templates existed (5.5a) prints on this. */
const DEFAULT_PAPER_SIZE: PrescriptionPaperSize = 'half_letter';

/**
 * `issued`: a signed consultation's prescription, from its snapshot. `draft`:
 * a preview of an unsigned one, from live data. `specimen`: the template
 * preview, with a sample patient.
 */
export type PrescriptionPrintKind = 'issued' | 'draft' | 'specimen';

/**
 * Where the signature goes: `wet`, a blank line the doctor signs by hand
 * (every issued prescription until stored signatures arrive in 5.5c); `none`
 * on a draft or a specimen, which are never valid prescriptions.
 */
export type SignatureLine = 'embedded' | 'wet' | 'none';

export interface PrescriptionPrintItem {
  position: number;
  genericName: string;
  brandName: string | null;
  strength: string | null;
  dosageForm: string | null;
  quantity: string | null;
  instructions: string;
  duration: string | null;
}

export interface PrescriptionPrintDocument {
  isDraft: boolean;
  isSpecimen: boolean;
  paperSize: PrescriptionPaperSize;
  prescriptionNumber: string | null;
  issuedAt: string | null;
  header: {
    clinicName: string;
    branchName: string;
    branchAddress: string | null;
    contactPhone: string | null;
    contactEmail: string | null;
    prescriberName: string;
    specialization: string | null;
    headerLines: string[];
    clinicHoursLines: string[];
  };
  patient: {
    fullName: string;
    ageYears: number | null;
    sex: PatientSex;
    address: string | null;
    /** `YYYY-MM-DD` in the branch's zone: the issue date, or today. */
    date: string;
  };
  items: PrescriptionPrintItem[];
  notes: string | null;
  footer: {
    prescriberName: string;
    prcLicenseNumber: string | null;
    ptrNumber: string | null;
    footerNote: string | null;
    /** The stored signature image arrives in 5.5c; always `null` until then. */
    signature: null;
    signatureLine: SignatureLine;
  };
}

/**
 * Everything the frontend needs to lay out and print a prescription
 * (plans/04-prescriptions §5.4): data, not HTML (P9). The frontend places the
 * "Rx" symbol, the generic name above the brand, and the signature line.
 */
export function buildPrescriptionPrintDocument({
  kind,
  details,
  prescriptionNumber,
  issuedAt,
  printDate,
  items,
  notes,
}: {
  kind: PrescriptionPrintKind;
  details: PrescriptionDetailsColumns;
  prescriptionNumber: string | null;
  issuedAt: Date | null;
  printDate: string;
  items: PrescriptionPrintItem[];
  notes: string | null;
}): PrescriptionPrintDocument {
  return {
    isDraft: kind === 'draft',
    isSpecimen: kind === 'specimen',
    paperSize: details.paperSize ?? DEFAULT_PAPER_SIZE,
    prescriptionNumber,
    issuedAt: issuedAt?.toISOString() ?? null,
    header: {
      clinicName: details.clinicName,
      branchName: details.branchName,
      branchAddress: details.branchAddress,
      contactPhone: details.clinicContactPhone,
      contactEmail: details.clinicContactEmail,
      prescriberName: details.prescriberName,
      specialization: details.prescriberSpecialization,
      headerLines: details.prescriberHeaderLines,
      clinicHoursLines: details.clinicHoursLines,
    },
    patient: {
      fullName: details.patientFullName,
      ageYears: details.patientAgeYears,
      sex: details.patientSex,
      address: details.patientAddress,
      date: printDate,
    },
    items,
    notes,
    footer: {
      prescriberName: details.prescriberName,
      prcLicenseNumber: details.prescriberPrcLicenseNumber,
      ptrNumber: details.prescriberPtrNumber,
      footerNote: details.prescriberFooterNote,
      signature: null,
      signatureLine: kind === 'issued' ? 'wet' : 'none',
    },
  };
}
