import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { updateWithVersion } from '../../../common/versioning/update-with-version.js';
import { RequestContext } from '../../../context/request-context.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import {
  APPOINTMENT_RELATIONS,
  type AppointmentVersionDto,
  type CancelAppointmentDto,
} from '../dto/appointment.dto.js';
import {
  type AppointmentTransition,
  assertTransitionAllowed,
} from './appointment.policy.js';

interface TransitionPlan {
  buildTransition: (branchTimeZone: string) => AppointmentTransition;
  changes: Prisma.AppointmentUncheckedUpdateManyInput;
  auditAction: string;
}

/** The status changes of an appointment (plans/04-appointments §6). Tenant-scoped client only. */
@Injectable()
export class AppointmentTransitionsService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  checkInAppointment({
    appointmentId,
    dto,
  }: {
    appointmentId: string;
    dto: AppointmentVersionDto;
  }) {
    const now = this.clock.now();
    return this.applyTransition({
      appointmentId,
      expectedVersion: dto.version,
      buildTransition: (timeZone) => ({ action: 'check_in', now, timeZone }),
      changes: { status: 'checked_in', checkedInAt: now },
      auditAction: 'appointment.checked_in',
    });
  }

  cancelAppointment({
    appointmentId,
    dto,
  }: {
    appointmentId: string;
    dto: CancelAppointmentDto;
  }) {
    return this.applyTransition({
      appointmentId,
      expectedVersion: dto.version,
      buildTransition: () => ({ action: 'cancel' }),
      changes: {
        status: 'cancelled',
        cancelledAt: this.clock.now(),
        cancelReason: dto.reason,
      },
      auditAction: 'appointment.cancelled',
    });
  }

  markAppointmentNoShow({
    appointmentId,
    dto,
  }: {
    appointmentId: string;
    dto: AppointmentVersionDto;
  }) {
    const now = this.clock.now();
    return this.applyTransition({
      appointmentId,
      expectedVersion: dto.version,
      buildTransition: () => ({ action: 'no_show', now }),
      changes: { status: 'no_show' },
      auditAction: 'appointment.no_show',
    });
  }

  /** The version is checked before the state, so a caller looking at old data reloads first. */
  private applyTransition({
    appointmentId,
    expectedVersion,
    buildTransition,
    changes,
    auditAction,
  }: TransitionPlan & { appointmentId: string; expectedVersion: number }) {
    const updatedByMembershipId = this.context.membershipId;
    if (!updatedByMembershipId) {
      throw new Error('No membership in the request context.');
    }
    return this.db.$transaction(async (tx) => {
      const currentAppointment = await tx.appointment.findUnique({
        where: { id: appointmentId },
        include: {
          branch: {
            select: {
              timezone: true,
              tenant: { select: { timezone: true } },
            },
          },
        },
      });
      if (!currentAppointment) throw new DomainError('NOT_FOUND');
      if (currentAppointment.version !== expectedVersion) {
        throw new DomainError('VERSION_CONFLICT');
      }
      const { branch } = currentAppointment;
      assertTransitionAllowed({
        appointment: currentAppointment,
        transition: buildTransition(branch.timezone ?? branch.tenant.timezone),
      });
      const changedAppointment = await updateWithVersion({
        id: appointmentId,
        expectedVersion,
        updateMatching: (where) =>
          tx.appointment.updateMany({
            where,
            data: {
              ...changes,
              updatedByMembershipId,
              version: { increment: 1 },
            },
          }),
        findCurrent: () =>
          tx.appointment.findUnique({
            where: { id: appointmentId },
            include: APPOINTMENT_RELATIONS,
          }),
      });
      await this.audit.recordAuditEntry(tx, {
        action: auditAction,
        entityType: 'appointment',
        entityId: appointmentId,
        changedFields: Object.keys(changes).sort(),
      });
      return changedAppointment;
    });
  }
}
