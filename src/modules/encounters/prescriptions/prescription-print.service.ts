import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { getBranchDate } from '../../../common/time/branch-day.js';
import type {
  Prescription,
  PrescriptionItem,
} from '../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { PrescriberDetailsService } from '../../practitioners/prescriber/prescriber-details.service.js';
import { PrescriptionShareLinkService } from './sharing/prescription-share-link.service.js';
import {
  buildPrescriptionPrintDocument,
  type PrescriptionPrintDocument,
  type PrescriptionPrintItem,
} from './prescription-print-document.js';
import {
  buildPrescriptionDetails,
  PRESCRIPTION_PLACE_AND_PATIENT_SELECT,
  type PrescriptionDetailsColumns,
  type PrescriptionDetailsSource,
} from './prescription-snapshot.js';

/** The template preview's invented patient: never a real record (no read is logged). */
const SPECIMEN_PATIENT: PrescriptionDetailsSource['patient'] = {
  firstName: 'Juan',
  middleName: null,
  lastName: 'Dela Cruz',
  suffix: null,
  sex: 'male',
  birthDate: new Date('1990-01-15T00:00:00Z'),
  addressLine: 'Sample address',
  city: null,
  province: null,
};
const SPECIMEN_ITEMS: PrescriptionPrintItem[] = [
  {
    position: 1,
    genericName: 'Amoxicillin',
    brandName: 'Brand name',
    strength: '500 mg',
    dosageForm: 'capsule',
    quantity: '#21',
    instructions: 'One capsule three times a day',
    duration: '7 days',
  },
  {
    position: 2,
    genericName: 'Paracetamol',
    brandName: null,
    strength: '500 mg',
    dosageForm: 'tablet',
    quantity: '#10',
    instructions: 'One tablet every 4 hours as needed for fever',
    duration: null,
  },
];

function toPrintItem(item: PrescriptionItem): PrescriptionPrintItem {
  return {
    position: item.position,
    genericName: item.genericName,
    brandName: item.brandName,
    strength: item.strength,
    dosageForm: item.dosageForm,
    quantity: item.quantity,
    instructions: item.instructions,
    duration: item.duration,
  };
}

/** The snapshot an issued prescription carries (the check constraint keeps it whole). */
function toIssuedDetails(
  issuedPrescription: Prescription,
): PrescriptionDetailsColumns {
  return {
    prescriberName: issuedPrescription.prescriberName!,
    prescriberSpecialization: issuedPrescription.prescriberSpecialization,
    prescriberPrcLicenseNumber: issuedPrescription.prescriberPrcLicenseNumber,
    prescriberPtrNumber: issuedPrescription.prescriberPtrNumber,
    prescriberHeaderLines: issuedPrescription.prescriberHeaderLines,
    prescriberFooterNote: issuedPrescription.prescriberFooterNote,
    paperSize: issuedPrescription.paperSize,
    clinicHoursLines: issuedPrescription.clinicHoursLines,
    clinicName: issuedPrescription.clinicName!,
    branchName: issuedPrescription.branchName!,
    branchAddress: issuedPrescription.branchAddress,
    clinicContactPhone: issuedPrescription.clinicContactPhone,
    clinicContactEmail: issuedPrescription.clinicContactEmail,
    patientFullName: issuedPrescription.patientFullName!,
    patientSex: issuedPrescription.patientSex!,
    patientBirthDate: issuedPrescription.patientBirthDate,
    patientAgeYears: issuedPrescription.patientAgeYears,
    patientAddress: issuedPrescription.patientAddress,
  };
}

/**
 * The printable prescription (plans/04-prescriptions §5.3, §5.4). An issued
 * prescription is printed from its snapshot only; a draft is previewed from
 * live data, never with a number or a signature. Printing a consultation's
 * prescription is a read of the medical record and is logged, fail-closed,
 * like the record itself (ADR-0017). Tenant-scoped client only.
 */
@Injectable()
export class PrescriptionPrintService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly prescriberDetails: PrescriberDetailsService,
    private readonly shareLinks: PrescriptionShareLinkService,
  ) {}

  /** The print document, logged as a read of the medical record. */
  async getPrescriptionPrintDocument(encounterId: string) {
    const printDocument =
      await this.buildPrescriptionPrintDocument(encounterId);
    await this.audit.recordAuditEntry(this.db, {
      action: 'encounter.prescription_printed',
      entityType: 'encounter',
      entityId: encounterId,
    });
    return printDocument;
  }

  /**
   * The print document without logging the read: for a caller that logs its
   * own action (the PDF, plans/04-prescription-sharing §6.1).
   */
  async buildPrescriptionPrintDocument(
    encounterId: string,
  ): Promise<PrescriptionPrintDocument> {
    const encounter = await this.db.encounter.findUnique({
      where: { id: encounterId },
      select: {
        status: true,
        practitionerMembershipId: true,
        branchId: true,
        ...PRESCRIPTION_PLACE_AND_PATIENT_SELECT,
        prescription: { include: { items: { orderBy: { position: 'asc' } } } },
      },
    });
    if (!encounter?.prescription) throw new DomainError('NOT_FOUND');
    if (encounter.status === 'voided') throw new DomainError('CONFLICT');
    const prescription = encounter.prescription;
    const timeZone =
      encounter.branch.timezone ?? encounter.branch.tenant.timezone;
    const items = prescription.items.map(toPrintItem);

    let printDocument;
    if (encounter.status === 'finalized') {
      const issuedAt = prescription.issuedAt!;
      printDocument = buildPrescriptionPrintDocument({
        kind: 'issued',
        details: toIssuedDetails(prescription),
        prescriptionNumber: prescription.prescriptionNumber,
        issuedAt,
        printDate: getBranchDate({ instant: issuedAt, timeZone }),
        items,
        notes: prescription.notes,
        signature: prescription.signatureId
          ? await this.prescriberDetails.loadSignatureForPrint(
              prescription.signatureId,
            )
          : null,
        verificationUrl: await this.shareLinks.findActiveShareLinkUrl(
          prescription.id,
        ),
      });
    } else {
      const now = this.clock.now();
      const { prescriber, template, clinicHoursLines } =
        await this.prescriberDetails.loadPrescriberDetails(this.db, {
          membershipId: encounter.practitionerMembershipId,
          branchId: encounter.branchId,
        });
      printDocument = buildPrescriptionPrintDocument({
        kind: 'draft',
        details: buildPrescriptionDetails({
          onInstant: now,
          prescriber,
          template,
          clinicHoursLines,
          branch: encounter.branch,
          patient: encounter.patient,
        }),
        prescriptionNumber: null,
        issuedAt: null,
        printDate: getBranchDate({ instant: now, timeZone }),
        items,
        notes: prescription.notes,
        signature: null,
      });
    }
    return printDocument;
  }

  /**
   * A specimen of a doctor's prescription at a branch, with an invented
   * patient and items, for the template settings screen. No patient data, so
   * not logged.
   */
  async previewPrescriptionTemplate({
    profileId,
    branchId,
  }: {
    profileId: string;
    branchId: string;
  }) {
    const profile =
      await this.prescriberDetails.findManageablePractitionerProfile(profileId);
    const branch = await this.db.branch.findUnique({
      where: { id: branchId },
      select: PRESCRIPTION_PLACE_AND_PATIENT_SELECT.branch.select,
    });
    if (!branch) throw new DomainError('NOT_FOUND');
    const now = this.clock.now();
    const { prescriber, template, clinicHoursLines } =
      await this.prescriberDetails.loadPrescriberDetails(this.db, {
        membershipId: profile.membershipId,
        branchId,
      });
    return buildPrescriptionPrintDocument({
      kind: 'specimen',
      details: buildPrescriptionDetails({
        onInstant: now,
        prescriber,
        template,
        clinicHoursLines,
        branch,
        patient: SPECIMEN_PATIENT,
      }),
      prescriptionNumber: null,
      issuedAt: null,
      printDate: getBranchDate({
        instant: now,
        timeZone: branch.timezone ?? branch.tenant.timezone,
      }),
      items: SPECIMEN_ITEMS,
      notes: null,
      signature: null,
    });
  }
}
