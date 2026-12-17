import { Injectable } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain-error.js';
import { Clock } from '../../common/security/clock.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { OpenShareLink } from '../encounters/prescriptions/sharing/shared-prescription.service.js';
import { ShareLinkUrlService } from '../encounters/prescriptions/sharing/share-link-url.service.js';

/**
 * Finds which clinic a share-link token belongs to. A public request has no
 * clinic yet, so this one lookup uses the unscoped client; everything after it
 * runs on the tenant client in the link's clinic. Every refusal is the same
 * `404 NOT_FOUND` (unknown, forged, expired, revoked, clinic not active), so a
 * caller learns nothing about which links exist (S10).
 */
@Injectable()
export class ShareLinkResolverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly urls: ShareLinkUrlService,
    private readonly clock: Clock,
  ) {}

  async resolveShareLink(
    token: string,
  ): Promise<OpenShareLink & { tenantId: string }> {
    const linkId = this.urls.readLinkIdFromToken(token);
    if (!linkId) throw new DomainError('NOT_FOUND');
    const shareLink = await this.prisma.prescriptionShareLink.findUnique({
      where: { id: linkId },
      select: {
        tenantId: true,
        expiresAt: true,
        revokedAt: true,
        tenant: { select: { status: true } },
        prescription: { select: { encounterId: true } },
      },
    });
    if (
      !shareLink ||
      shareLink.revokedAt ||
      shareLink.expiresAt <= this.clock.now() ||
      shareLink.tenant.status !== 'active'
    ) {
      throw new DomainError('NOT_FOUND');
    }
    return {
      linkId,
      tenantId: shareLink.tenantId,
      encounterId: shareLink.prescription.encounterId,
      expiresAt: shareLink.expiresAt,
    };
  }
}
