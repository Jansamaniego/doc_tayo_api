import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { getPostgresErrorCode } from '../../../common/errors/postgres-error.js';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import type { TenantTransaction } from '../../../prisma/tenant-prisma.service.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { CurrentPasswordService } from '../../auth/password/current-password.service.js';
import type {
  ReplaceSignatureDto,
  SignatureResponse,
} from '../dto/signature.dto.js';
import { PrescriberDetailsService } from '../prescriber/prescriber-details.service.js';
import { decodeSignatureImage, toImageDataUrl } from './signature-image.js';

const UNIQUE_VIOLATION_SQLSTATE = '23505';
const ACTIVE_SIGNATURE_SELECT = {
  id: true,
  image: true,
  contentType: true,
  widthPx: true,
  heightPx: true,
  createdAt: true,
} as const;

function toSignatureResponse(signature: {
  id: string;
  image: Uint8Array;
  contentType: string;
  widthPx: number;
  heightPx: number;
  createdAt: Date;
}): SignatureResponse {
  return {
    id: signature.id,
    imageDataUrl: toImageDataUrl(signature.image, signature.contentType),
    contentType: signature.contentType,
    widthPx: signature.widthPx,
    heightPx: signature.heightPx,
    uploadedAt: signature.createdAt.toISOString(),
  };
}

/**
 * A doctor's stored signature (plans/04-prescriptions §5.1, §7.1, §7.4;
 * ADR-0018). Only the doctor sees or stores it, after re-entering their
 * password; a manager may only remove it. Replacing or removing retires the
 * row and keeps it, because issued prescriptions point at it. Tenant-scoped
 * client only.
 */
@Injectable()
export class PractitionerSignatureService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
    private readonly prescriberDetails: PrescriberDetailsService,
    private readonly currentPassword: CurrentPasswordService,
  ) {}

  /** The caller's own signature in use, or `null`. */
  async getOwnSignature(profileId: string): Promise<SignatureResponse | null> {
    await this.prescriberDetails.findOwnPractitionerProfile(profileId);
    const activeSignature = await this.db.practitionerSignature.findFirst({
      where: { practitionerProfileId: profileId, retiredAt: null },
      select: ACTIVE_SIGNATURE_SELECT,
    });
    return activeSignature ? toSignatureResponse(activeSignature) : null;
  }

  /**
   * Checked in this order: the caller's own profile, an active profile, the
   * image, then the password (the expensive check last). Then, in one
   * transaction, the signature in use is retired and the new one stored.
   */
  async replaceSignature({
    profileId,
    dto,
  }: {
    profileId: string;
    dto: ReplaceSignatureDto;
  }): Promise<SignatureResponse> {
    const profile =
      await this.prescriberDetails.findOwnPractitionerProfile(profileId);
    if (!profile.isActive) throw new DomainError('NOT_A_PRACTITIONER');
    const signatureImage = decodeSignatureImage(dto.imageBase64);
    await this.currentPassword.assertCurrentPassword(dto.currentPassword);
    const uploadingMembershipId = profile.membershipId;
    const now = this.clock.now();
    try {
      const storedSignature = await this.db.$transaction(async (tx) => {
        await this.retireActiveSignature(tx, {
          profileId,
          retiringMembershipId: uploadingMembershipId,
          retiredAt: now,
        });
        const createdSignature = await tx.practitionerSignature.create({
          data: {
            tenantId: this.context.requireTenant(),
            practitionerProfileId: profileId,
            // A copy on its own ArrayBuffer, as the Prisma `Bytes` type asks.
            image: new Uint8Array(signatureImage.bytes),
            contentType: signatureImage.contentType,
            byteSize: signatureImage.byteSize,
            widthPx: signatureImage.widthPx,
            heightPx: signatureImage.heightPx,
            sha256: signatureImage.sha256,
            uploadedByMembershipId: uploadingMembershipId,
            createdAt: now,
          },
          select: ACTIVE_SIGNATURE_SELECT,
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'practitioner.signature_uploaded',
          entityType: 'practitioner_profile',
          entityId: profileId,
          changedFields: ['signature'],
        });
        return createdSignature;
      });
      return toSignatureResponse(storedSignature);
    } catch (error) {
      // Two uploads at once: the second meets the one-active-signature index.
      if (getPostgresErrorCode(error) === UNIQUE_VIOLATION_SQLSTATE) {
        throw new DomainError('CONFLICT');
      }
      throw error;
    }
  }

  /** The doctor, or a manager; `NOT_FOUND` when no signature is in use. */
  async removeSignature(profileId: string): Promise<void> {
    await this.prescriberDetails.findManageablePractitionerProfile(profileId);
    const removingMembershipId = this.context.membershipId;
    if (!removingMembershipId) {
      throw new Error('No membership in the request context.');
    }
    await this.db.$transaction(async (tx) => {
      const retiredCount = await this.retireActiveSignature(tx, {
        profileId,
        retiringMembershipId: removingMembershipId,
        retiredAt: this.clock.now(),
      });
      if (retiredCount === 0) throw new DomainError('NOT_FOUND');
      await this.audit.recordAuditEntry(tx, {
        action: 'practitioner.signature_removed',
        entityType: 'practitioner_profile',
        entityId: profileId,
        changedFields: ['signature'],
      });
    });
  }

  /** Retires the signature in use, if any; the row stays (no `DELETE` grant). */
  private async retireActiveSignature(
    tx: TenantTransaction,
    {
      profileId,
      retiringMembershipId,
      retiredAt,
    }: { profileId: string; retiringMembershipId: string; retiredAt: Date },
  ): Promise<number> {
    const { count } = await tx.practitionerSignature.updateMany({
      where: { practitionerProfileId: profileId, retiredAt: null },
      data: { retiredAt, retiredByMembershipId: retiringMembershipId },
    });
    return count;
  }
}
