import { Injectable } from '@nestjs/common';
import {
  DomainError,
  rejectField,
} from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { ENCOUNTER_RELATIONS } from '../dto/encounter.dto.js';
import type { RecordVitalSignsDto } from '../dto/vital-signs.dto.js';
import {
  lockDraftEncounter,
  rethrowEncounterWriteError,
} from '../drafting/encounter-draft-guard.js';
import {
  findMeasuredAtProblem,
  findVitalSignsProblem,
  VITAL_SIGN_LIMITS,
  type VitalSignField,
} from './vital-sign-ranges.js';

const MAX_VITAL_SIGN_SETS_PER_ENCOUNTER = 20;
const VITAL_SIGN_FIELDS = Object.keys(VITAL_SIGN_LIMITS) as VitalSignField[];

/** The measurement names a set holds, for the audit entry (never the values). */
const measuredFieldNames = (
  measurements: Partial<Record<VitalSignField, unknown>>,
) =>
  VITAL_SIGN_FIELDS.filter(
    (field) =>
      measurements[field] !== null && measurements[field] !== undefined,
  ).sort();

/** Vital signs of a draft consultation (plans/04-encounters §5.2). Tenant-scoped client only. */
@Injectable()
export class EncounterVitalSignsService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  async recordVitalSigns({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: RecordVitalSignsDto;
  }) {
    const recordedByMembershipId = this.requireMembershipId();
    const { measuredAt, ...measurements } = dto;
    const measurementProblem = findVitalSignsProblem(measurements);
    if (measurementProblem) {
      rejectField(measurementProblem.field, measurementProblem.code);
    }
    const now = this.clock.now();
    try {
      return await this.db.$transaction(async (tx) => {
        await lockDraftEncounter(tx, {
          encounterId,
          updatedByMembershipId: recordedByMembershipId,
          whenNotDraft: 'RECORD_FINALIZED',
        });
        const encounter = await tx.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          select: { startedAt: true, _count: { select: { vitalSigns: true } } },
        });
        const measuredAtInstant = measuredAt ? new Date(measuredAt) : now;
        const timeProblem = findMeasuredAtProblem({
          measuredAt: measuredAtInstant,
          startedAt: encounter.startedAt,
          now,
        });
        if (timeProblem) rejectField(timeProblem.field, timeProblem.code);
        if (encounter._count.vitalSigns >= MAX_VITAL_SIGN_SETS_PER_ENCOUNTER) {
          throw new DomainError('CONFLICT');
        }
        await tx.vitalSigns.create({
          data: {
            ...measurements,
            tenantId: this.context.requireTenant(),
            encounterId,
            measuredAt: measuredAtInstant,
            recordedByMembershipId,
          },
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.vital_signs_recorded',
          entityType: 'encounter',
          entityId: encounterId,
          changedFields: measuredFieldNames(measurements),
        });
        return tx.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          include: ENCOUNTER_RELATIONS,
        });
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }

  /** A mistyped set is removed while the consultation is a draft. */
  async removeVitalSigns({
    encounterId,
    vitalSignsId,
  }: {
    encounterId: string;
    vitalSignsId: string;
  }) {
    const updatedByMembershipId = this.requireMembershipId();
    try {
      return await this.db.$transaction(async (tx) => {
        await lockDraftEncounter(tx, {
          encounterId,
          updatedByMembershipId,
          whenNotDraft: 'RECORD_FINALIZED',
        });
        const vitalSigns = await tx.vitalSigns.findFirst({
          where: { id: vitalSignsId, encounterId },
        });
        if (!vitalSigns) throw new DomainError('NOT_FOUND');
        await tx.vitalSigns.delete({ where: { id: vitalSignsId } });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.vital_signs_removed',
          entityType: 'encounter',
          entityId: encounterId,
          changedFields: measuredFieldNames(vitalSigns),
        });
        return tx.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          include: ENCOUNTER_RELATIONS,
        });
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }

  private requireMembershipId(): string {
    const membershipId = this.context.membershipId;
    if (!membershipId) throw new Error('No membership in the request context.');
    return membershipId;
  }
}
