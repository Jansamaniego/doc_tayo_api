import { Injectable } from '@nestjs/common';
import { rejectField } from '../../../common/errors/domain-error.js';
import { comparePartialDates } from '../../../common/validation/partial-date.decorator.js';
import { RequestContext } from '../../../context/request-context.js';
import {
  type ChangeWithReasonDto,
  RECORDED_BY_RELATION,
  sentFieldNames,
  type StopMedicationDto,
} from '../dto/clinical-entry.dto.js';
import type { RecordMedicationDto } from '../dto/medication.dto.js';
import { assertSectionHasRoom } from '../entries/clinical-entry.policy.js';
import { ClinicalEntryWriter } from '../entries/clinical-entry-writer.service.js';

const MEDICATION_ENTITY_TYPE = 'patient_medication';

/** Current and past medications (plans/04-clinical-history §4, §5.2). Tenant-scoped client only. */
@Injectable()
export class PatientMedicationsService {
  constructor(
    private readonly context: RequestContext,
    private readonly writer: ClinicalEntryWriter,
  ) {}

  recordMedication({
    patientId,
    dto,
  }: {
    patientId: string;
    dto: RecordMedicationDto;
  }) {
    return this.writer.writeForPatient({
      patientId,
      write: async (tx, actingMembershipId) => {
        assertSectionHasRoom(
          await tx.patientMedication.count({ where: { patientId } }),
        );
        const medication = await tx.patientMedication.create({
          data: {
            genericName: dto.genericName,
            brandName: dto.brandName,
            strength: dto.strength,
            instructions: dto.instructions,
            startedOn: dto.startedOn,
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
          result: medication,
          auditEntry: {
            action: 'patient_medication.recorded',
            entityType: MEDICATION_ENTITY_TYPE,
            entityId: medication.id,
            changedFields: sentFieldNames(dto),
          },
        };
      },
    });
  }

  /** Stopped on a date not before it was started (compared at the coarser precision). */
  stopMedication({
    patientId,
    entryId,
    dto,
  }: {
    patientId: string;
    entryId: string;
    dto: StopMedicationDto;
  }) {
    const stoppedOn = dto.stoppedOn ?? null;
    return this.writer.changeEntryStatus({
      patientId,
      entryId,
      entryKind: 'medication',
      newStatus: 'stopped',
      expectedVersion: dto.version,
      findEntry: (tx) =>
        tx.patientMedication.findFirst({
          where: { id: entryId, patientId },
          include: RECORDED_BY_RELATION,
        }),
      assertEntryChangeAllowed: (currentMedication) => {
        if (
          stoppedOn &&
          currentMedication.startedOn &&
          comparePartialDates(stoppedOn, currentMedication.startedOn) < 0
        ) {
          rejectField('stoppedOn', 'OUT_OF_RANGE');
        }
      },
      updateMatching: (tx, { where, actingMembershipId }) =>
        tx.patientMedication.updateMany({
          where,
          data: {
            status: 'stopped',
            stoppedOn,
            updatedByMembershipId: actingMembershipId,
            version: { increment: 1 },
          },
        }),
      auditEntry: {
        action: 'patient_medication.stopped',
        entityType: MEDICATION_ENTITY_TYPE,
        changedFields: stoppedOn ? ['status', 'stoppedOn'] : ['status'],
      },
    });
  }

  markMedicationEnteredInError({
    patientId,
    entryId,
    dto,
  }: {
    patientId: string;
    entryId: string;
    dto: ChangeWithReasonDto;
  }) {
    return this.writer.changeEntryStatus({
      patientId,
      entryId,
      entryKind: 'medication',
      newStatus: 'entered_in_error',
      expectedVersion: dto.version,
      findEntry: (tx) =>
        tx.patientMedication.findFirst({
          where: { id: entryId, patientId },
          include: RECORDED_BY_RELATION,
        }),
      updateMatching: (tx, { where, actingMembershipId }) =>
        tx.patientMedication.updateMany({
          where,
          data: {
            status: 'entered_in_error',
            statusReason: dto.reason,
            // A stop date belongs to a stopped medication only (check constraint).
            stoppedOn: null,
            updatedByMembershipId: actingMembershipId,
            version: { increment: 1 },
          },
        }),
      auditEntry: {
        action: 'patient_medication.marked_in_error',
        entityType: MEDICATION_ENTITY_TYPE,
        changedFields: ['status', 'statusReason'],
      },
    });
  }
}
