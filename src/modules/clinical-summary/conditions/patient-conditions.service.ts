import { Injectable } from '@nestjs/common';
import { rejectField } from '../../../common/errors/domain-error.js';
import { comparePartialDates } from '../../../common/validation/partial-date.decorator.js';
import { RequestContext } from '../../../context/request-context.js';
import {
  type ChangeWithReasonDto,
  RECORDED_BY_RELATION,
  type ResolveConditionDto,
  sentFieldNames,
} from '../dto/clinical-entry.dto.js';
import type { RecordConditionDto } from '../dto/condition.dto.js';
import { assertSectionHasRoom } from '../entries/clinical-entry.policy.js';
import { ClinicalEntryWriter } from '../entries/clinical-entry-writer.service.js';

const CONDITION_ENTITY_TYPE = 'patient_condition';

/** The problem list (plans/04-clinical-history §4, §5.2). Tenant-scoped client only. */
@Injectable()
export class PatientConditionsService {
  constructor(
    private readonly context: RequestContext,
    private readonly writer: ClinicalEntryWriter,
  ) {}

  /** A duplicate active description is refused by the partial unique index (409 CONFLICT_UNIQUE). */
  recordCondition({
    patientId,
    dto,
  }: {
    patientId: string;
    dto: RecordConditionDto;
  }) {
    return this.writer.writeForPatient({
      patientId,
      write: async (tx, actingMembershipId) => {
        assertSectionHasRoom(
          await tx.patientCondition.count({ where: { patientId } }),
        );
        const condition = await tx.patientCondition.create({
          data: {
            description: dto.description,
            icd10Code: dto.icd10Code,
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
          result: condition,
          auditEntry: {
            action: 'patient_condition.recorded',
            entityType: CONDITION_ENTITY_TYPE,
            entityId: condition.id,
            changedFields: sentFieldNames(dto),
          },
        };
      },
    });
  }

  /** Resolved on a date not before its onset (compared at the coarser precision). */
  resolveCondition({
    patientId,
    entryId,
    dto,
  }: {
    patientId: string;
    entryId: string;
    dto: ResolveConditionDto;
  }) {
    const resolvedOn = dto.resolvedOn ?? null;
    return this.writer.changeEntryStatus({
      patientId,
      entryId,
      entryKind: 'condition',
      newStatus: 'resolved',
      expectedVersion: dto.version,
      findEntry: (tx) =>
        tx.patientCondition.findFirst({
          where: { id: entryId, patientId },
          include: RECORDED_BY_RELATION,
        }),
      assertEntryChangeAllowed: (currentCondition) => {
        if (
          resolvedOn &&
          currentCondition.onset &&
          comparePartialDates(resolvedOn, currentCondition.onset) < 0
        ) {
          rejectField('resolvedOn', 'OUT_OF_RANGE');
        }
      },
      updateMatching: (tx, { where, actingMembershipId }) =>
        tx.patientCondition.updateMany({
          where,
          data: {
            status: 'resolved',
            resolvedOn,
            updatedByMembershipId: actingMembershipId,
            version: { increment: 1 },
          },
        }),
      auditEntry: {
        action: 'patient_condition.resolved',
        entityType: CONDITION_ENTITY_TYPE,
        changedFields: resolvedOn ? ['resolvedOn', 'status'] : ['status'],
      },
    });
  }

  markConditionEnteredInError({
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
      entryKind: 'condition',
      newStatus: 'entered_in_error',
      expectedVersion: dto.version,
      findEntry: (tx) =>
        tx.patientCondition.findFirst({
          where: { id: entryId, patientId },
          include: RECORDED_BY_RELATION,
        }),
      updateMatching: (tx, { where, actingMembershipId }) =>
        tx.patientCondition.updateMany({
          where,
          data: {
            status: 'entered_in_error',
            statusReason: dto.reason,
            // A resolve date belongs to a resolved condition only (check constraint).
            resolvedOn: null,
            updatedByMembershipId: actingMembershipId,
            version: { increment: 1 },
          },
        }),
      auditEntry: {
        action: 'patient_condition.marked_in_error',
        entityType: CONDITION_ENTITY_TYPE,
        changedFields: ['status', 'statusReason'],
      },
    });
  }
}
