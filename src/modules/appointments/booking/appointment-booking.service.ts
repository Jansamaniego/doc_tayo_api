import { Injectable } from '@nestjs/common';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { DEFAULT_SERVICE } from '../../service-catalog/default-service.js';
import {
  APPOINTMENT_RELATIONS,
  type BookAppointmentDto,
} from '../dto/appointment.dto.js';
import { runSlotTransaction } from './appointment-overlap.js';
import {
  assertAppointmentTimesAllowed,
  assertCanBeBooked,
  rejectBookingField,
} from './booking-rules.js';

const MILLISECONDS_PER_MINUTE = 60_000;

/** Uses ONLY the tenant-scoped client; the clinic and the member come from the context. */
@Injectable()
export class AppointmentBookingService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /**
   * Books a slot, or registers a walk-in who is here now. Two people booking one
   * slot at once are settled by the database's exclusion constraint.
   */
  async bookAppointment(dto: BookAppointmentDto) {
    const tenantId = this.context.requireTenant();
    const bookingMembershipId = this.context.membershipId;
    if (!bookingMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const isWalkIn = dto.kind === 'walk_in';
    if (isWalkIn) {
      if (dto.startsAt !== undefined) {
        rejectBookingField('startsAt', 'INVALID_VALUE');
      }
      if (dto.endsAt !== undefined) {
        rejectBookingField('endsAt', 'INVALID_VALUE');
      }
    }
    const now = this.clock.now();

    return runSlotTransaction(() =>
      this.db.$transaction(async (tx) => {
        const { service } = await assertCanBeBooked(tx, dto);
        // A walk-in starts on arrival and its end is only an estimate.
        const startsAt = isWalkIn ? now : new Date(dto.startsAt!);
        const estimatedMinutes = (service ?? DEFAULT_SERVICE)
          .defaultDurationMinutes;
        const endsAt = isWalkIn
          ? new Date(
              startsAt.getTime() + estimatedMinutes * MILLISECONDS_PER_MINUTE,
            )
          : new Date(dto.endsAt!);
        if (!isWalkIn) {
          assertAppointmentTimesAllowed({ startsAt, endsAt, now });
        }
        const appointment = await tx.appointment.create({
          data: {
            tenantId,
            branchId: dto.branchId,
            patientId: dto.patientId,
            practitionerMembershipId: dto.practitionerMembershipId,
            serviceId: dto.serviceId,
            kind: dto.kind,
            status: isWalkIn ? 'checked_in' : 'scheduled',
            checkedInAt: isWalkIn ? now : null,
            startsAt,
            endsAt,
            reason: dto.reason,
            createdByMembershipId: bookingMembershipId,
            updatedByMembershipId: bookingMembershipId,
          },
          include: APPOINTMENT_RELATIONS,
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'appointment.booked',
          entityType: 'appointment',
          entityId: appointment.id,
          // Only what the caller sent: a validated body also carries every undeclared field as undefined.
          changedFields: Object.entries(dto)
            .filter(([, value]) => value !== undefined)
            .map(([field]) => field)
            .sort(),
        });
        return appointment;
      }),
    );
  }
}
