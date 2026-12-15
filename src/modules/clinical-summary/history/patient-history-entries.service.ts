import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../../context/request-context.js';
import {
  type ChangeWithReasonDto,
  RECORDED_BY_RELATION,
  sentFieldNames,
} from '../dto/clinical-entry.dto.js';
import type { RecordHistoryEntryDto } from '../dto/history-entry.dto.js';
import { assertSectionHasRoom } from '../entries/clinical-entry.policy.js';
import { ClinicalEntryWriter } from '../entries/clinical-entry-writer.service.js';

const HISTORY_ENTRY_ENTITY_TYPE = 'patient_history_entry';

/** Past surgeries and hospital stays, family and social history (plans/04-clinical-history §4, §5.2). Tenant-scoped client only. */
@Injectable()
export class PatientHistoryEntriesService {
  constructor(
    private readonly context: RequestContext,
    private readonly writer: ClinicalEntryWriter,
  ) {}

  recordHistoryEntry({
    patientId,
    dto,
  }: {
    patientId: string;
    dto: RecordHistoryEntryDto;
  }) {
    return this.writer.writeForPatient({
      patientId,
      write: async (tx, actingMembershipId) => {
        assertSectionHasRoom(
          await tx.patientHistoryEntry.count({ where: { patientId } }),
        );
        const historyEntry = await tx.patientHistoryEntry.create({
          data: {
            category: dto.category,
            description: dto.description,
            relative: dto.relative,
            occurredOn: dto.occurredOn,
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
          result: historyEntry,
          auditEntry: {
            action: 'patient_history_entry.recorded',
            entityType: HISTORY_ENTRY_ENTITY_TYPE,
            entityId: historyEntry.id,
            changedFields: sentFieldNames(dto),
          },
        };
      },
    });
  }

  markHistoryEntryEnteredInError({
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
      entryKind: 'historyEntry',
      newStatus: 'entered_in_error',
      expectedVersion: dto.version,
      findEntry: (tx) =>
        tx.patientHistoryEntry.findFirst({
          where: { id: entryId, patientId },
          include: RECORDED_BY_RELATION,
        }),
      updateMatching: (tx, { where, actingMembershipId }) =>
        tx.patientHistoryEntry.updateMany({
          where,
          data: {
            status: 'entered_in_error',
            statusReason: dto.reason,
            updatedByMembershipId: actingMembershipId,
            version: { increment: 1 },
          },
        }),
      auditEntry: {
        action: 'patient_history_entry.marked_in_error',
        entityType: HISTORY_ENTRY_ENTITY_TYPE,
        changedFields: ['status', 'statusReason'],
      },
    });
  }
}
