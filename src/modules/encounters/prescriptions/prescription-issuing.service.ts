import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../../context/request-context.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { PrescriberDetailsService } from '../../practitioners/prescriber/prescriber-details.service.js';
import {
  assertPrescriberDetailsComplete,
  resolvePrescriptionSignatureId,
} from '../lifecycle/encounter.policy.js';
import {
  buildPrescriptionDetails,
  formatPrescriptionNumber,
  PRESCRIPTION_PLACE_AND_PATIENT_SELECT,
} from './prescription-snapshot.js';

const PRESCRIPTION_NUMBER_COUNTER_KEY = 'prescription_number';

/**
 * Issues the prescription of a consultation being signed (plans/04-prescriptions
 * §7.3). Runs inside the signing transaction, while the encounter is still a
 * draft: the database refuses any change to the prescription once the status
 * has moved on. Tenant-scoped client only.
 */
@Injectable()
export class PrescriptionIssuingService {
  constructor(
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly prescriberDetails: PrescriberDetailsService,
  ) {}

  /**
   * Checks the doctor's profile first, then takes the clinic's next number
   * (row-locked, so concurrent signatures get consecutive numbers; a refused
   * signature rolls its number back) and writes the snapshot, the doctor's
   * template and hours at the branch included (5.5b), and the signature in
   * use at this moment unless the template asks for a hand signature (5.5c). A consultation
   * without a prescription is left alone.
   */
  async issuePrescription(
    tx: TenantTransaction,
    { encounterId, issuedAt }: { encounterId: string; issuedAt: Date },
  ): Promise<void> {
    const prescription = await tx.prescription.findFirst({
      where: { encounterId },
      select: { id: true },
    });
    if (!prescription) return;
    const encounter = await tx.encounter.findUniqueOrThrow({
      where: { id: encounterId },
      select: {
        practitionerMembershipId: true,
        branchId: true,
        ...PRESCRIPTION_PLACE_AND_PATIENT_SELECT,
      },
    });
    const { prescriber, template, clinicHoursLines, activeSignatureId } =
      await this.prescriberDetails.loadPrescriberDetails(tx, {
        membershipId: encounter.practitionerMembershipId,
        branchId: encounter.branchId,
      });
    assertPrescriberDetailsComplete(prescriber);
    const signatureId = resolvePrescriptionSignatureId({
      embedSignature: template.embedSignature,
      activeSignatureId,
    });

    const tenantId = this.context.requireTenant();
    await tx.tenantCounter.createMany({
      data: [{ tenantId, key: PRESCRIPTION_NUMBER_COUNTER_KEY, value: 0 }],
      skipDuplicates: true,
    });
    const counter = await tx.tenantCounter.update({
      where: {
        tenantId_key: { tenantId, key: PRESCRIPTION_NUMBER_COUNTER_KEY },
      },
      data: { value: { increment: 1 } },
    });
    await tx.prescription.update({
      where: { id: prescription.id },
      data: {
        prescriptionNumber: formatPrescriptionNumber(counter.value),
        issuedAt,
        signatureId,
        ...buildPrescriptionDetails({
          onInstant: issuedAt,
          prescriber,
          template,
          clinicHoursLines,
          branch: encounter.branch,
          patient: encounter.patient,
        }),
      },
    });
    await this.audit.recordAuditEntry(tx, {
      action: 'encounter.prescription_issued',
      entityType: 'encounter',
      entityId: encounterId,
      changedFields: ['prescriptionNumber'],
    });
  }
}
