import { Injectable, Logger } from '@nestjs/common';
import { MailError, Mailer } from '@nestjs/mail';
import {
  NonRetryableMessageError,
  OnOutboxMessage,
  type OutboxHandlerContext,
} from '@nestjs/outbox';
import { DomainError } from '../../../../common/errors/domain-error.js';
import { RequestContext } from '../../../../context/request-context.js';
import type { MailPayloads } from '../../../mail/mail-queue.service.js';
import { PrescriptionMail } from '../../../mail/mails/emails.js';
import { PrescriptionPrintService } from '../prescription-print.service.js';
import { formatPrintDate } from './print-date.js';
import { renderPrescriptionPdf } from './prescription-pdf.js';

/**
 * Sends a queued prescription email (plans/04-prescription-sharing §6.2, S7).
 * It lives with the prescriptions, not in the mail module, because it renders
 * the PDF at delivery from the issued snapshot: the outbox row holds ids only.
 * Runs in the clinic of the message, outside any request. Logs the message id
 * and type only, never the address.
 */
@Injectable()
export class PrescriptionEmailDeliveryHandler {
  private readonly logger = new Logger(PrescriptionEmailDeliveryHandler.name);

  constructor(
    private readonly mailer: Mailer,
    private readonly printing: PrescriptionPrintService,
  ) {}

  @OnOutboxMessage('mail.prescription', { consumer: 'mail-prescription' })
  deliverPrescriptionEmail(
    payload: MailPayloads['prescription'],
    { message, signal }: OutboxHandlerContext,
  ): Promise<void> {
    return RequestContext.run({ tenantId: payload.tenantId }, async () => {
      const printDocument = await this.loadIssuedPrintDocument(
        payload.encounterId,
      );
      if (!printDocument) {
        this.logger.warn({
          message: 'prescription email dropped: no longer issued',
          id: message.id,
          type: message.topic,
        });
        return;
      }
      const pdfBytes = await renderPrescriptionPdf(printDocument);
      const prescriptionNumber = printDocument.prescriptionNumber!;
      try {
        await this.mailer.send(PrescriptionMail, {
          to: payload.to,
          data: {
            clinicName: printDocument.header.clinicName,
            prescriberName: printDocument.header.prescriberName,
            issuedOn: formatPrintDate(printDocument.patient.date),
            prescriptionNumber,
            clinicContactEmail: printDocument.header.contactEmail,
            personalMessage: payload.personalMessage,
          },
          attachments: [
            {
              filename: `${prescriptionNumber}.pdf`,
              content: pdfBytes,
              contentType: 'application/pdf',
            },
          ],
          // A redelivery keeps its Message-ID, so receivers can de-duplicate.
          idempotencyKey: message.id,
          signal,
          // The outbox retries with its own backoff and dead-letters what never succeeds.
          retry: false,
        });
      } catch (error) {
        // A refused address or sender will not be accepted later.
        if (error instanceof MailError && error.permanent) {
          throw new NonRetryableMessageError(error.message, { cause: error });
        }
        throw error;
      }
      this.logger.log({
        message: 'email sent',
        id: message.id,
        type: message.topic,
      });
    });
  }

  /** `null` when the prescription is no longer issued or found (a safeguard: only a draft can be voided). */
  private async loadIssuedPrintDocument(encounterId: string) {
    try {
      const printDocument =
        await this.printing.buildPrescriptionPrintDocument(encounterId);
      return printDocument.isDraft ? null : printDocument;
    } catch (error) {
      if (
        error instanceof DomainError &&
        (error.code === 'NOT_FOUND' || error.code === 'CONFLICT')
      ) {
        return null;
      }
      throw error;
    }
  }
}
