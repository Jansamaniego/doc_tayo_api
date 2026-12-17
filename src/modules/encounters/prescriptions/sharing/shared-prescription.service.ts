import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../../common/errors/domain-error.js';
import { TenantPrismaService } from '../../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../../audit/audit.service.js';
import type { PrescriptionPrintDocument } from '../prescription-print-document.js';
import { PrescriptionPrintService } from '../prescription-print.service.js';
import { PrescriptionPdfService } from './prescription-pdf.service.js';

/** A share link that the public route already found active, in an active clinic. */
export interface OpenShareLink {
  linkId: string;
  encounterId: string;
  expiresAt: Date;
}

/**
 * What a share link opens (plans/04-prescription-sharing §6.3). Runs in the
 * link's clinic, set by the public route, with no user: the audit rows have no
 * actor and no IP (S12). A consultation that is not (or no longer) issued answers
 * like an unknown link (only a draft can be voided, so this is a safeguard).
 */
@Injectable()
export class SharedPrescriptionService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly printing: PrescriptionPrintService,
    private readonly pdfs: PrescriptionPdfService,
  ) {}

  async openSharedPrescription(openLink: OpenShareLink): Promise<{
    status: 'valid';
    expiresAt: string;
    prescription: PrescriptionPrintDocument;
  }> {
    const printDocument = await answerNotFoundUnlessIssued(() =>
      this.printing.buildPrescriptionPrintDocument(openLink.encounterId),
    );
    if (printDocument.isDraft) throw new DomainError('NOT_FOUND');
    await this.audit.recordAuditEntry(this.db, {
      action: 'prescription.share_link_opened',
      entityType: 'prescription_share_link',
      entityId: openLink.linkId,
    });
    return {
      status: 'valid',
      expiresAt: openLink.expiresAt.toISOString(),
      prescription: printDocument,
    };
  }

  /** The PDF, logged as a download of the record like the signed-in one. */
  getSharedPrescriptionPdf(openLink: OpenShareLink) {
    return answerNotFoundUnlessIssued(() =>
      this.pdfs.getPrescriptionPdf(openLink.encounterId),
    );
  }
}

/** A voided or no longer issued prescription is, to a link, an unknown one (S10). */
async function answerNotFoundUnlessIssued<T>(
  loadPrescription: () => Promise<T>,
): Promise<T> {
  try {
    return await loadPrescription();
  } catch (error) {
    if (
      error instanceof DomainError &&
      (error.code === 'CONFLICT' || error.code === 'PRESCRIPTION_NOT_ISSUED')
    ) {
      throw new DomainError('NOT_FOUND');
    }
    throw error;
  }
}
