import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';
import type { RecordAllergyDto } from '../dto/allergy.dto.js';
import {
  type ChangeWithReasonDto,
  RECORDED_BY_RELATION,
  sentFieldNames,
} from '../dto/clinical-entry.dto.js';
import { assertSectionHasRoom } from '../entries/clinical-entry.policy.js';
import { ClinicalEntryWriter } from '../entries/clinical-entry-writer.service.js';
import { deriveAllergyState } from './allergy-state.js';

const ALLERGY_ENTITY_TYPE = 'patient_allergy';

/**
 * Allergies and the "no known allergies" confirmation (plans/04-clinical-history
 * §4, §5.2). Both first write the patient's assessment row, which locks it, so
 * a confirmation and a new allergy saved at the same time take turns and
 * never leave both. Tenant-scoped client only.
 */
@Injectable()
export class PatientAllergiesService {
  constructor(
    private readonly context: RequestContext,
    private readonly writer: ClinicalEntryWriter,
    private readonly clock: Clock,
  ) {}

  recordAllergy({
    patientId,
    dto,
  }: {
    patientId: string;
    dto: RecordAllergyDto;
  }) {
    return this.writer.writeForPatient({
      patientId,
      write: async (tx, actingMembershipId) => {
        // A new allergy ends any "no known allergies" confirmation.
        await this.lockAllergyAssessment(tx, {
          patientId,
          noKnownAllergiesAt: null,
          noKnownAllergiesByMembershipId: null,
        });
        assertSectionHasRoom(
          await tx.patientAllergy.count({ where: { patientId } }),
        );
        const allergy = await tx.patientAllergy.create({
          data: {
            substance: dto.substance,
            category: dto.category,
            reaction: dto.reaction,
            severity: dto.severity,
            onset: dto.onset,
            notes: dto.notes,
            tenantId: this.context.requireTenant(),
            patientId,
            createdByMembershipId: actingMembershipId,
            updatedByMembershipId: actingMembershipId,
            ...this.writer.recordingTimes(),
          },
          include: RECORDED_BY_RELATION,
        });
        return {
          result: allergy,
          auditEntry: {
            action: 'patient_allergy.recorded',
            entityType: ALLERGY_ENTITY_TYPE,
            entityId: allergy.id,
            changedFields: sentFieldNames(dto),
          },
        };
      },
    });
  }

  /** A clinician asked, and the patient has none: refused while an allergy is active. */
  confirmNoKnownAllergies(patientId: string) {
    return this.writer.writeForPatient({
      patientId,
      write: async (tx, actingMembershipId) => {
        const assessment = await this.lockAllergyAssessment(tx, {
          patientId,
          noKnownAllergiesAt: this.clock.now(),
          noKnownAllergiesByMembershipId: actingMembershipId,
        });
        const activeAllergyCount = await tx.patientAllergy.count({
          where: { patientId, status: 'active' },
        });
        if (activeAllergyCount > 0) throw new DomainError('CONFLICT');
        return {
          result: {
            patientId,
            allergyState: deriveAllergyState({
              activeAllergyCount,
              noKnownAllergiesAt: assessment.noKnownAllergiesAt,
            }),
            noKnownAllergiesAt: assessment.noKnownAllergiesAt,
          },
          auditEntry: {
            action: 'patient_allergy.no_known_confirmed',
            entityType: 'patient',
            entityId: patientId,
            changedFields: ['noKnownAllergiesAt'],
          },
        };
      },
    });
  }

  inactivateAllergy({
    patientId,
    entryId,
    dto,
  }: {
    patientId: string;
    entryId: string;
    dto: ChangeWithReasonDto;
  }) {
    return this.changeAllergyStatus({
      patientId,
      entryId,
      dto,
      newStatus: 'inactive',
      action: 'patient_allergy.inactivated',
    });
  }

  markAllergyEnteredInError({
    patientId,
    entryId,
    dto,
  }: {
    patientId: string;
    entryId: string;
    dto: ChangeWithReasonDto;
  }) {
    return this.changeAllergyStatus({
      patientId,
      entryId,
      dto,
      newStatus: 'entered_in_error',
      action: 'patient_allergy.marked_in_error',
    });
  }

  private changeAllergyStatus({
    patientId,
    entryId,
    dto,
    newStatus,
    action,
  }: {
    patientId: string;
    entryId: string;
    dto: ChangeWithReasonDto;
    newStatus: 'inactive' | 'entered_in_error';
    action: string;
  }) {
    return this.writer.changeEntryStatus({
      patientId,
      entryId,
      entryKind: 'allergy',
      newStatus,
      expectedVersion: dto.version,
      findEntry: (tx) =>
        tx.patientAllergy.findFirst({
          where: { id: entryId, patientId },
          include: RECORDED_BY_RELATION,
        }),
      updateMatching: (tx, { where, actingMembershipId }) =>
        tx.patientAllergy.updateMany({
          where,
          data: {
            status: newStatus,
            statusReason: dto.reason,
            updatedByMembershipId: actingMembershipId,
            version: { increment: 1 },
          },
        }),
      auditEntry: {
        action,
        entityType: ALLERGY_ENTITY_TYPE,
        changedFields: ['status', 'statusReason'],
      },
    });
  }

  /**
   * Creates the patient's assessment row on first use (`ON CONFLICT DO
   * NOTHING`, safe when two first writes race) and then updates it, which
   * takes its row lock until the transaction ends.
   */
  private async lockAllergyAssessment(
    tx: TenantTransaction,
    {
      patientId,
      noKnownAllergiesAt,
      noKnownAllergiesByMembershipId,
    }: {
      patientId: string;
      noKnownAllergiesAt: Date | null;
      noKnownAllergiesByMembershipId: string | null;
    },
  ) {
    const tenantId = this.context.requireTenant();
    await tx.patientAllergyAssessment.createMany({
      data: [{ tenantId, patientId }],
      skipDuplicates: true,
    });
    return tx.patientAllergyAssessment.update({
      where: { tenantId_patientId: { tenantId, patientId } },
      data: { noKnownAllergiesAt, noKnownAllergiesByMembershipId },
    });
  }
}
