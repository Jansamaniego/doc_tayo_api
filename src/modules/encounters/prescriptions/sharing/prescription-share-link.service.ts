import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../../common/errors/domain-error.js';
import {
  getPostgresErrorCode,
  UNIQUE_VIOLATION_SQLSTATE,
} from '../../../../common/errors/postgres-error.js';
import { Clock } from '../../../../common/security/clock.js';
import { RequestContext } from '../../../../context/request-context.js';
import type { PrescriptionShareLink } from '../../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../../audit/audit.service.js';
import { ShareLinkUrlService } from './share-link-url.service.js';

/** How long a link opens the prescription (plans/04-prescription-sharing S10). */
const SHARE_LINK_LIFETIME_MS = 30 * 24 * 60 * 60 * 1000;

export interface PrescriptionShareLinkView {
  url: string;
  createdAt: string;
  expiresAt: string;
}

/**
 * A signed consultation's share link (plans/04-prescription-sharing §6.3): at
 * most one that is not revoked per prescription (S13, a partial unique index).
 * Creating answers the active link when there is one. An expired link that
 * was never revoked is revoked by whoever makes the next one, so the index
 * holds. Tenant-scoped client only.
 */
@Injectable()
export class PrescriptionShareLinkService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly context: RequestContext,
    private readonly urls: ShareLinkUrlService,
  ) {}

  async createShareLink(
    encounterId: string,
  ): Promise<PrescriptionShareLinkView> {
    const prescriptionId = await this.findIssuedPrescriptionId(encounterId);
    const actorMembershipId = this.context.membershipId!;
    try {
      const shareLink = await this.db.$transaction(async (tx) => {
        const now = this.clock.now();
        const unrevokedLink = await tx.prescriptionShareLink.findFirst({
          where: { prescriptionId, revokedAt: null },
        });
        if (unrevokedLink && unrevokedLink.expiresAt > now)
          return unrevokedLink;
        if (unrevokedLink) {
          await tx.prescriptionShareLink.update({
            where: { id: unrevokedLink.id },
            data: { revokedAt: now, revokedByMembershipId: actorMembershipId },
          });
        }
        const createdLink = await tx.prescriptionShareLink.create({
          data: {
            tenantId: this.context.requireTenant(),
            prescriptionId,
            createdByMembershipId: actorMembershipId,
            createdAt: now,
            expiresAt: new Date(now.getTime() + SHARE_LINK_LIFETIME_MS),
          },
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'encounter.prescription_share_link_created',
          entityType: 'encounter',
          entityId: encounterId,
        });
        return createdLink;
      });
      return this.toShareLinkView(shareLink);
    } catch (error) {
      // Two creates at once: the second meets the one-active-link index and
      // answers the link the first one made.
      if (getPostgresErrorCode(error) === UNIQUE_VIOLATION_SQLSTATE) {
        const concurrentLink = await this.findActiveShareLink(prescriptionId);
        if (concurrentLink) return this.toShareLinkView(concurrentLink);
      }
      throw error;
    }
  }

  async getShareLink(
    encounterId: string,
  ): Promise<PrescriptionShareLinkView | null> {
    const prescriptionId = await this.findIssuedPrescriptionId(encounterId);
    const activeLink = await this.findActiveShareLink(prescriptionId);
    return activeLink ? this.toShareLinkView(activeLink) : null;
  }

  async revokeShareLink(encounterId: string): Promise<void> {
    const prescriptionId = await this.findIssuedPrescriptionId(encounterId);
    await this.db.$transaction(async (tx) => {
      const activeLink = await tx.prescriptionShareLink.findFirst({
        where: {
          prescriptionId,
          revokedAt: null,
          expiresAt: { gt: this.clock.now() },
        },
      });
      if (!activeLink) throw new DomainError('NOT_FOUND');
      await tx.prescriptionShareLink.update({
        where: { id: activeLink.id },
        data: {
          revokedAt: this.clock.now(),
          revokedByMembershipId: this.context.membershipId!,
        },
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'encounter.prescription_share_link_revoked',
        entityType: 'encounter',
        entityId: encounterId,
      });
    });
  }

  /** The active link's URL, for the QR on the PDF and the print document; `null` without one. */
  async findActiveShareLinkUrl(prescriptionId: string): Promise<string | null> {
    const activeLink = await this.findActiveShareLink(prescriptionId);
    return activeLink ? this.urls.buildShareLinkUrl(activeLink.id) : null;
  }

  private findActiveShareLink(prescriptionId: string) {
    return this.db.prescriptionShareLink.findFirst({
      where: {
        prescriptionId,
        revokedAt: null,
        expiresAt: { gt: this.clock.now() },
      },
    });
  }

  /** Only a signed consultation's prescription is shared (S3). */
  private async findIssuedPrescriptionId(encounterId: string): Promise<string> {
    const encounter = await this.db.encounter.findUnique({
      where: { id: encounterId },
      select: { status: true, prescription: { select: { id: true } } },
    });
    if (!encounter?.prescription) throw new DomainError('NOT_FOUND');
    if (encounter.status === 'voided') throw new DomainError('CONFLICT');
    if (encounter.status !== 'finalized') {
      throw new DomainError('PRESCRIPTION_NOT_ISSUED');
    }
    return encounter.prescription.id;
  }

  private toShareLinkView(
    shareLink: PrescriptionShareLink,
  ): PrescriptionShareLinkView {
    return {
      url: this.urls.buildShareLinkUrl(shareLink.id),
      createdAt: shareLink.createdAt.toISOString(),
      expiresAt: shareLink.expiresAt.toISOString(),
    };
  }
}
