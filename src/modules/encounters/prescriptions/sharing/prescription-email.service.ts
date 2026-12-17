import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../../common/errors/domain-error.js';
import { Clock } from '../../../../common/security/clock.js';
import { RequestContext } from '../../../../context/request-context.js';
import { TenantPrismaService } from '../../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../../audit/audit.service.js';
import { MailQueue } from '../../../mail/mail-queue.service.js';
import type { EmailPrescriptionDto } from '../../dto/prescription.dto.js';

/**
 * Emails an issued prescription to the patient (plans/04-prescription-sharing
 * §6.2). The email is queued in the outbox in the same transaction as the
 * audit row, so it is sent if and only if the send was logged; the PDF is
 * rendered at delivery (`PrescriptionEmailDeliveryHandler`). The audit row
 * says whose address it went to by name only, never the address.
 */
@Injectable()
export class PrescriptionEmailService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly mail: MailQueue,
    private readonly clock: Clock,
    private readonly context: RequestContext,
  ) {}

  async emailPrescription({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: EmailPrescriptionDto;
  }): Promise<{ queuedAt: string; to: string }> {
    const encounter = await this.db.encounter.findUnique({
      where: { id: encounterId },
      select: {
        status: true,
        prescription: { select: { id: true } },
        patient: { select: { email: true } },
      },
    });
    if (!encounter?.prescription) throw new DomainError('NOT_FOUND');
    if (encounter.status === 'voided') throw new DomainError('CONFLICT');
    if (encounter.status !== 'finalized') {
      throw new DomainError('PRESCRIPTION_NOT_ISSUED');
    }
    const patientEmail = encounter.patient.email?.toLowerCase() ?? null;
    const recipientEmail = dto.to ?? patientEmail;
    if (!recipientEmail) throw new DomainError('PATIENT_EMAIL_MISSING');
    const isPatientEmail = recipientEmail === patientEmail;
    const personalMessage = dto.message ?? null;

    const queuedAt = this.clock.now();
    await this.db.$transaction(async (tx) => {
      await this.mail.enqueue(tx.transaction, 'prescription', {
        to: recipientEmail,
        tenantId: this.context.requireTenant(),
        encounterId,
        personalMessage,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'encounter.prescription_emailed',
        entityType: 'encounter',
        entityId: encounterId,
        changedFields: [
          isPatientEmail ? 'patientEmail' : 'otherEmail',
          ...(personalMessage ? ['message'] : []),
        ],
      });
    });
    this.mail.notify();
    return { queuedAt: queuedAt.toISOString(), to: recipientEmail };
  }
}
