import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../../common/dto/pagination.js';
import {
  DomainError,
  rejectField,
} from '../../../common/errors/domain-error.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  ENCOUNTER_HISTORY_RELATIONS,
  ENCOUNTER_RELATIONS,
  ENCOUNTER_SUMMARY_RELATIONS,
  type ListEncountersQuery,
  type ListPatientEncountersQuery,
} from '../dto/encounter.dto.js';

const NEWEST_FIRST = [
  { startedAt: 'desc' },
  { id: 'desc' },
] satisfies Prisma.EncounterOrderByWithRelationInput[];

/**
 * Consultation reads. A read of a medical record (the record, a patient's
 * history) is logged with who read it, after the read succeeds; if the log
 * cannot be written the read fails, so no record is ever shown unlogged
 * (plans/04 D9, ADR-0017). Tenant-scoped client only.
 */
@Injectable()
export class EncounterQueriesService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly audit: AuditService,
  ) {}

  async getEncounter(encounterId: string) {
    const encounter = await this.db.encounter.findUnique({
      where: { id: encounterId },
      include: ENCOUNTER_RELATIONS,
    });
    if (!encounter) throw new DomainError('NOT_FOUND');
    await this.audit.recordAuditEntry(this.db, {
      action: 'encounter.viewed',
      entityType: 'encounter',
      entityId: encounterId,
    });
    return encounter;
  }

  /** A patient's consultations, newest first; voided ones only on request (E7). */
  async listPatientEncounters({
    patientId,
    query,
  }: {
    patientId: string;
    query: ListPatientEncountersQuery;
  }) {
    const patient = await this.db.patient.findUnique({
      where: { id: patientId },
      select: { id: true },
    });
    if (!patient) throw new DomainError('NOT_FOUND');
    const where: Prisma.EncounterWhereInput = {
      patientId,
      ...(!query.includeVoided && { status: { not: 'voided' } }),
    };
    const [encounters, totalItems] = await Promise.all([
      this.db.encounter.findMany({
        where,
        include: ENCOUNTER_HISTORY_RELATIONS,
        orderBy: NEWEST_FIRST,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.encounter.count({ where }),
    ]);
    await this.audit.recordAuditEntry(this.db, {
      action: 'patient.history_viewed',
      entityType: 'patient',
      entityId: patientId,
    });
    return {
      encounters,
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }

  /**
   * Finding a consultation (the one of an appointment, a doctor's drafts).
   * The rows hold no clinical text, so this read is not logged (E8).
   */
  async listEncounters(query: ListEncountersQuery) {
    const { appointmentId, practitionerMembershipId, status } = query;
    if (!appointmentId && !practitionerMembershipId && !status) {
      rejectField('appointmentId', 'REQUIRED');
    }
    const where: Prisma.EncounterWhereInput = {
      appointmentId,
      practitionerMembershipId,
      status,
    };
    const [encounters, totalItems] = await Promise.all([
      this.db.encounter.findMany({
        where,
        include: ENCOUNTER_SUMMARY_RELATIONS,
        orderBy: NEWEST_FIRST,
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
      }),
      this.db.encounter.count({ where }),
    ]);
    return {
      encounters,
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }
}
