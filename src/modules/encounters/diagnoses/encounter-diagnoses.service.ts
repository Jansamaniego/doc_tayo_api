import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { RequestContext } from '../../../context/request-context.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService, changedFieldNames } from '../../audit/audit.service.js';
import type {
  AddDiagnosisDto,
  ChangeDiagnosisDto,
} from '../dto/diagnosis.dto.js';
import { ENCOUNTER_RELATIONS } from '../dto/encounter.dto.js';
import {
  lockDraftEncounter,
  rethrowEncounterWriteError,
} from '../drafting/encounter-draft-guard.js';

const MAX_DIAGNOSES_PER_ENCOUNTER = 20;

/** The diagnoses of a draft consultation (plans/04-encounters §5.2). Tenant-scoped client only. */
@Injectable()
export class EncounterDiagnosesService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  addDiagnosis({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: AddDiagnosisDto;
  }) {
    return this.writeDiagnosis(encounterId, async (tx, actingMembershipId) => {
      const diagnosisCount = await tx.diagnosis.count({
        where: { encounterId },
      });
      if (diagnosisCount >= MAX_DIAGNOSES_PER_ENCOUNTER) {
        throw new DomainError('CONFLICT');
      }
      if (dto.isPrimary)
        await this.clearPrimary(tx, { encounterId, actingMembershipId });
      await tx.diagnosis.create({
        data: {
          tenantId: this.context.requireTenant(),
          encounterId,
          description: dto.description,
          icd10Code: dto.icd10Code,
          isPrimary: dto.isPrimary,
          createdByMembershipId: actingMembershipId,
          updatedByMembershipId: actingMembershipId,
        },
      });
      return {
        action: 'encounter.diagnosis_added',
        // Only what the caller sent: a validated body also carries every undeclared field as undefined.
        changedFields: Object.entries(dto)
          .filter(([, value]) => value !== undefined)
          .map(([field]) => field)
          .sort(),
      };
    });
  }

  changeDiagnosis({
    encounterId,
    diagnosisId,
    dto,
  }: {
    encounterId: string;
    diagnosisId: string;
    dto: ChangeDiagnosisDto;
  }) {
    return this.writeDiagnosis(encounterId, async (tx, actingMembershipId) => {
      const currentDiagnosis = await this.findDiagnosis(tx, {
        encounterId,
        diagnosisId,
      });
      const fieldsToChange = {
        description: dto.description,
        icd10Code: dto.icd10Code,
        isPrimary: dto.isPrimary,
      };
      const changedFields = changedFieldNames(currentDiagnosis, fieldsToChange);
      if (changedFields.length === 0) return undefined;
      if (dto.isPrimary && !currentDiagnosis.isPrimary) {
        await this.clearPrimary(tx, { encounterId, actingMembershipId });
      }
      await tx.diagnosis.update({
        where: { id: diagnosisId },
        data: { ...fieldsToChange, updatedByMembershipId: actingMembershipId },
      });
      return { action: 'encounter.diagnosis_changed', changedFields };
    });
  }

  removeDiagnosis({
    encounterId,
    diagnosisId,
  }: {
    encounterId: string;
    diagnosisId: string;
  }) {
    return this.writeDiagnosis(encounterId, async (tx) => {
      const removedDiagnosis = await this.findDiagnosis(tx, {
        encounterId,
        diagnosisId,
      });
      await tx.diagnosis.delete({ where: { id: diagnosisId } });
      const changedFields = ['description'];
      if (removedDiagnosis.icd10Code !== null) changedFields.push('icd10Code');
      if (removedDiagnosis.isPrimary) changedFields.push('isPrimary');
      return {
        action: 'encounter.diagnosis_removed',
        changedFields: changedFields.sort(),
      };
    });
  }

  /**
   * Locks the draft (and moves its version on, E9), runs the change, records it
   * and answers with the whole consultation. `change` returns nothing when
   * nothing changed, and then no audit row is written.
   */
  private async writeDiagnosis(
    encounterId: string,
    change: (
      tx: TenantTransaction,
      actingMembershipId: string,
    ) => Promise<{ action: string; changedFields: string[] } | undefined>,
  ) {
    const actingMembershipId = this.context.membershipId;
    if (!actingMembershipId) {
      throw new Error('No membership in the request context.');
    }
    try {
      return await this.db.$transaction(async (tx) => {
        await lockDraftEncounter(tx, {
          encounterId,
          updatedByMembershipId: actingMembershipId,
          whenNotDraft: 'RECORD_FINALIZED',
        });
        const auditEntry = await change(tx, actingMembershipId);
        if (auditEntry) {
          await this.audit.recordAuditEntry(tx, {
            ...auditEntry,
            entityType: 'encounter',
            entityId: encounterId,
          });
        }
        return tx.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          include: ENCOUNTER_RELATIONS,
        });
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }

  /** A diagnosis of this encounter; another encounter's id is NOT_FOUND. */
  private async findDiagnosis(
    tx: TenantTransaction,
    { encounterId, diagnosisId }: { encounterId: string; diagnosisId: string },
  ) {
    const diagnosis = await tx.diagnosis.findFirst({
      where: { id: diagnosisId, encounterId },
    });
    if (!diagnosis) throw new DomainError('NOT_FOUND');
    return diagnosis;
  }

  /** At most one primary (E10): marking another one moves the flag. */
  private async clearPrimary(
    tx: TenantTransaction,
    {
      encounterId,
      actingMembershipId,
    }: { encounterId: string; actingMembershipId: string },
  ) {
    await tx.diagnosis.updateMany({
      where: { encounterId, isPrimary: true },
      data: { isPrimary: false, updatedByMembershipId: actingMembershipId },
    });
  }
}
