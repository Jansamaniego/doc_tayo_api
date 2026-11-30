import { Injectable } from '@nestjs/common';
import { RequestContext } from '../../../context/request-context.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { assertTransitionAllowed } from './appointment.policy.js';

/**
 * Completes an appointment when its consultation is signed (plans/04-encounters
 * §7.3, E11). Runs inside the signing transaction, so the appointment and the
 * signature commit together. Exported for the encounters module, which never
 * writes the appointments table itself.
 */
@Injectable()
export class AppointmentCompletionService {
  constructor(
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  /**
   * `checked_in` -> `completed`. An appointment in any other status (cancelled
   * at the desk while the doctor wrote) is left alone, and the consultation
   * still signs.
   */
  async completeAppointment(
    tx: TenantTransaction,
    { appointmentId }: { appointmentId: string },
  ): Promise<void> {
    const updatedByMembershipId = this.context.membershipId;
    if (!updatedByMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const appointment = await tx.appointment.findUnique({
      where: { id: appointmentId },
      select: { status: true, startsAt: true },
    });
    if (appointment?.status !== 'checked_in') return;
    assertTransitionAllowed({
      appointment,
      transition: { action: 'complete' },
    });
    const { count } = await tx.appointment.updateMany({
      where: { id: appointmentId, status: 'checked_in' },
      data: {
        status: 'completed',
        updatedByMembershipId,
        version: { increment: 1 },
      },
    });
    // A desk change that committed in between wins; the consultation still signs.
    if (count === 0) return;
    await this.audit.recordAuditEntry(tx, {
      action: 'appointment.completed',
      entityType: 'appointment',
      entityId: appointmentId,
      changedFields: ['status'],
    });
  }
}
