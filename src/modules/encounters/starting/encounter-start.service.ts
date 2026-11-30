import { Injectable } from '@nestjs/common';
import {
  DomainError,
  rejectField,
} from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  ENCOUNTER_RELATIONS,
  type StartEncounterDto,
} from '../dto/encounter.dto.js';
import { rethrowEncounterWriteError } from '../drafting/encounter-draft-guard.js';
import {
  assertAppointmentCanStartEncounter,
  assertIsActivePractitioner,
} from '../lifecycle/encounter.policy.js';

/** Opens a consultation (plans/04-encounters §7.1). Tenant-scoped client only. */
@Injectable()
export class EncounterStartService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /**
   * Checks in order: everything exists in this clinic (unknown and another
   * clinic's look the same), the branch is open, the practitioner can sign,
   * the patient is not archived, the appointment is this checked-in visit and
   * has no consultation yet. Two parallel starts for one appointment are
   * settled by the partial unique index.
   */
  async startEncounter(dto: StartEncounterDto) {
    const tenantId = this.context.requireTenant();
    const startedByMembershipId = this.context.membershipId;
    if (!startedByMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const now = this.clock.now();
    try {
      return await this.db.$transaction(async (tx) => {
        const patient = await tx.patient.findUnique({
          where: { id: dto.patientId },
          select: { archivedAt: true },
        });
        const branch = await tx.branch.findUnique({
          where: { id: dto.branchId },
          select: { isActive: true },
        });
        const practitionerMember = await tx.tenantMembership.findUnique({
          where: { id: dto.practitionerMembershipId },
          select: {
            status: true,
            practitionerProfile: { select: { isActive: true } },
          },
        });
        const appointment = dto.appointmentId
          ? await tx.appointment.findUnique({
              where: { id: dto.appointmentId },
              select: { status: true, patientId: true, branchId: true },
            })
          : undefined;
        if (
          !patient ||
          !branch ||
          !practitionerMember ||
          appointment === null
        ) {
          throw new DomainError('NOT_FOUND');
        }
        if (!branch.isActive) rejectField('branchId', 'INVALID_VALUE');
        assertIsActivePractitioner(practitionerMember);
        if (patient.archivedAt) throw new DomainError('PATIENT_ARCHIVED');
        if (appointment) {
          assertAppointmentCanStartEncounter({
            appointment,
            patientId: dto.patientId,
            branchId: dto.branchId,
          });
          const openEncounter = await tx.encounter.findFirst({
            where: {
              appointmentId: dto.appointmentId,
              status: { not: 'voided' },
            },
            select: { id: true },
          });
          if (openEncounter) throw new DomainError('CONFLICT');
        }
        const encounter = await tx.encounter.create({
          data: {
            tenantId,
            patientId: dto.patientId,
            branchId: dto.branchId,
            practitionerMembershipId: dto.practitionerMembershipId,
            appointmentId: dto.appointmentId,
            startedAt: now,
            createdByMembershipId: startedByMembershipId,
            updatedByMembershipId: startedByMembershipId,
          },
          include: ENCOUNTER_RELATIONS,
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.started',
          entityType: 'encounter',
          entityId: encounter.id,
          // Only what the caller sent: a validated body also carries every undeclared field as undefined.
          changedFields: Object.entries(dto)
            .filter(([, value]) => value !== undefined)
            .map(([field]) => field)
            .sort(),
        });
        return encounter;
      });
    } catch (error) {
      rethrowEncounterWriteError(error);
    }
  }
}
