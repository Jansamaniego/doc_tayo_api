import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/security/clock.js';
import { DomainError } from '../../../common/errors/domain-error.js';
import { updateWithVersion } from '../../../common/versioning/update-with-version.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService, changedFieldNames } from '../../audit/audit.service.js';
import {
  type ArchivePatientDto,
  type UnarchivePatientDto,
  type UpdatePatientDto,
  toPatientColumns,
} from '../dto/patient.dto.js';

/** Uses ONLY the tenant-scoped client; a patient of another clinic is simply not found. */
@Injectable()
export class PatientRecordsService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  async getPatient(patientId: string) {
    const patient = await this.db.patient.findUnique({
      where: { id: patientId },
    });
    if (!patient) throw new DomainError('NOT_FOUND');
    return patient;
  }

  /**
   * Optimistic locking (plans/04 §7.9): the caller sends the version it read.
   * A patch that changes nothing keeps the version and writes no audit entry,
   * but a stale version is still a conflict (the caller is looking at old data).
   */
  updatePatient({
    patientId,
    dto,
  }: {
    patientId: string;
    dto: UpdatePatientDto;
  }) {
    const { version: expectedVersion, ...fields } = dto;
    const patch = toPatientColumns(fields);
    return this.db.$transaction(async (tx) => {
      const currentPatient = await tx.patient.findUnique({
        where: { id: patientId },
      });
      if (!currentPatient) throw new DomainError('NOT_FOUND');
      const changedFields = changedFieldNames(currentPatient, patch);
      if (changedFields.length === 0) {
        if (currentPatient.version !== expectedVersion) {
          throw new DomainError('VERSION_CONFLICT');
        }
        return currentPatient;
      }
      const updatedPatient = await updateWithVersion({
        id: patientId,
        expectedVersion,
        updateMatching: (where) =>
          tx.patient.updateMany({
            where,
            data: {
              ...patch,
              updatedByMembershipId: this.requireMembershipId(),
              version: { increment: 1 },
            },
          }),
        findCurrent: () => tx.patient.findUnique({ where: { id: patientId } }),
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'patient.updated',
        entityType: 'patient',
        entityId: patientId,
        changedFields,
      });
      return updatedPatient;
    });
  }

  archivePatient({
    patientId,
    dto,
  }: {
    patientId: string;
    dto: ArchivePatientDto;
  }) {
    return this.db.$transaction(async (tx) => {
      const currentPatient = await tx.patient.findUnique({
        where: { id: patientId },
      });
      if (!currentPatient) throw new DomainError('NOT_FOUND');
      if (currentPatient.archivedAt) throw new DomainError('CONFLICT');
      const archivedPatient = await updateWithVersion({
        id: patientId,
        expectedVersion: dto.version,
        updateMatching: (where) =>
          tx.patient.updateMany({
            where,
            data: {
              archivedAt: this.clock.now(),
              archiveReason: dto.reason,
              updatedByMembershipId: this.requireMembershipId(),
              version: { increment: 1 },
            },
          }),
        findCurrent: () => tx.patient.findUnique({ where: { id: patientId } }),
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'patient.archived',
        entityType: 'patient',
        entityId: patientId,
        changedFields: ['archiveReason', 'archivedAt'],
      });
      return archivedPatient;
    });
  }

  unarchivePatient({
    patientId,
    dto,
  }: {
    patientId: string;
    dto: UnarchivePatientDto;
  }) {
    return this.db.$transaction(async (tx) => {
      const currentPatient = await tx.patient.findUnique({
        where: { id: patientId },
      });
      if (!currentPatient) throw new DomainError('NOT_FOUND');
      if (!currentPatient.archivedAt) throw new DomainError('CONFLICT');
      const unarchivedPatient = await updateWithVersion({
        id: patientId,
        expectedVersion: dto.version,
        updateMatching: (where) =>
          tx.patient.updateMany({
            where,
            data: {
              archivedAt: null,
              archiveReason: null,
              updatedByMembershipId: this.requireMembershipId(),
              version: { increment: 1 },
            },
          }),
        findCurrent: () => tx.patient.findUnique({ where: { id: patientId } }),
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'patient.unarchived',
        entityType: 'patient',
        entityId: patientId,
        changedFields: ['archiveReason', 'archivedAt'],
      });
      return unarchivedPatient;
    });
  }

  private requireMembershipId(): string {
    const membershipId = this.context.membershipId;
    if (!membershipId) throw new Error('No membership in the request context.');
    return membershipId;
  }
}
