import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { updateWithVersion } from '../../../common/versioning/update-with-version.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService, changedFieldNames } from '../../audit/audit.service.js';
import {
  APPOINTMENT_RELATIONS,
  type RescheduleAppointmentDto,
} from '../dto/appointment.dto.js';
import { assertReschedulable } from '../lifecycle/appointment.policy.js';
import { runSlotTransaction } from './appointment-overlap.js';
import {
  assertAppointmentTimesAllowed,
  assertCanBeBooked,
} from './booking-rules.js';

/** Uses ONLY the tenant-scoped client; an appointment of another clinic is simply not found. */
@Injectable()
export class AppointmentReschedulingService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /**
   * Moves or edits a booked appointment. The version is checked before the state,
   * so a caller looking at old data reloads first. A patch that changes nothing
   * keeps the version and writes no audit entry.
   */
  async rescheduleAppointment({
    appointmentId,
    dto,
  }: {
    appointmentId: string;
    dto: RescheduleAppointmentDto;
  }) {
    const updatedByMembershipId = this.context.membershipId;
    if (!updatedByMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const { version: expectedVersion, startsAt, endsAt, ...fields } = dto;
    const patch = {
      ...fields,
      startsAt: startsAt === undefined ? undefined : new Date(startsAt),
      endsAt: endsAt === undefined ? undefined : new Date(endsAt),
    };

    return runSlotTransaction(() =>
      this.db.$transaction(async (tx) => {
        const findAppointment = () =>
          tx.appointment.findUnique({
            where: { id: appointmentId },
            include: APPOINTMENT_RELATIONS,
          });
        const currentAppointment = await findAppointment();
        if (!currentAppointment) throw new DomainError('NOT_FOUND');
        if (currentAppointment.version !== expectedVersion) {
          throw new DomainError('VERSION_CONFLICT');
        }
        assertReschedulable(currentAppointment);
        const changedFields = changedFieldNames(currentAppointment, patch);
        if (changedFields.length === 0) return currentAppointment;

        // The practitioner and patient are always re-checked; a service only when newly chosen.
        await assertCanBeBooked(tx, {
          patientId: currentAppointment.patientId,
          practitionerMembershipId:
            patch.practitionerMembershipId ??
            currentAppointment.practitionerMembershipId,
          serviceId: changedFields.includes('serviceId')
            ? patch.serviceId
            : undefined,
        });
        if (
          changedFields.includes('startsAt') ||
          changedFields.includes('endsAt')
        ) {
          assertAppointmentTimesAllowed({
            startsAt: patch.startsAt ?? currentAppointment.startsAt,
            endsAt: patch.endsAt ?? currentAppointment.endsAt,
            now: this.clock.now(),
          });
        }
        const rescheduled = await updateWithVersion({
          id: appointmentId,
          expectedVersion,
          updateMatching: (where) =>
            tx.appointment.updateMany({
              where,
              data: {
                ...patch,
                updatedByMembershipId,
                version: { increment: 1 },
              },
            }),
          findCurrent: findAppointment,
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'appointment.rescheduled',
          entityType: 'appointment',
          entityId: appointmentId,
          changedFields,
        });
        return rescheduled;
      }),
    );
  }
}
