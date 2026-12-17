import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../../common/errors/domain-error.js';
import { TenantPrismaService } from '../../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../../audit/audit.service.js';
import { PrescriptionPrintService } from '../prescription-print.service.js';
import { renderPrescriptionPdf } from './prescription-pdf.js';

/**
 * An issued prescription as a PDF, for the device's share sheet and for
 * downloading (plans/04-prescription-sharing §6.1, 5.5d-1). Rendered on every
 * request from the snapshot; nothing is stored (S4). Logged as a read of the
 * medical record, fail-closed: no log row, no PDF (ADR-0017). Tenant-scoped
 * client only.
 */
@Injectable()
export class PrescriptionPdfService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly printing: PrescriptionPrintService,
  ) {}

  async getPrescriptionPdf(
    encounterId: string,
  ): Promise<{ fileName: string; pdfBytes: Buffer }> {
    const printDocument =
      await this.printing.buildPrescriptionPrintDocument(encounterId);
    if (printDocument.isDraft) {
      throw new DomainError('PRESCRIPTION_NOT_ISSUED');
    }
    const pdfBytes = await renderPrescriptionPdf(printDocument);
    await this.audit.recordAuditEntry(this.db, {
      action: 'encounter.prescription_pdf_downloaded',
      entityType: 'encounter',
      entityId: encounterId,
    });
    return { fileName: `${printDocument.prescriptionNumber}.pdf`, pdfBytes };
  }
}
