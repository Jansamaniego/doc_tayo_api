import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { getPostgresErrorCode } from '../../../common/errors/postgres-error.js';
import { updateWithVersion } from '../../../common/versioning/update-with-version.js';
import { RequestContext } from '../../../context/request-context.js';
import type { PrescriptionTemplate } from '../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService, changedFieldNames } from '../../audit/audit.service.js';
import type {
  PrescriptionTemplateResponse,
  SavePrescriptionTemplateDto,
} from '../dto/prescription-template.dto.js';
import {
  PRESCRIPTION_TEMPLATE_DEFAULTS,
  type PrescriptionTemplateSettings,
  PrescriberDetailsService,
} from '../prescriber/prescriber-details.service.js';

const UNIQUE_VIOLATION_SQLSTATE = '23505';

function toTemplateResponse({
  profileId,
  storedTemplate,
  hasActiveSignature,
}: {
  profileId: string;
  storedTemplate: PrescriptionTemplate | null;
  hasActiveSignature: boolean;
}): PrescriptionTemplateResponse {
  const settings = storedTemplate ?? PRESCRIPTION_TEMPLATE_DEFAULTS;
  return {
    profileId,
    headerLines: settings.headerLines,
    footerNote: settings.footerNote,
    showClinicHours: settings.showClinicHours,
    embedSignature: settings.embedSignature,
    paperSize: settings.paperSize,
    version: storedTemplate?.version ?? 0,
    updatedAt: storedTemplate?.updatedAt.toISOString() ?? null,
    hasActiveSignature,
  };
}

/**
 * A practitioner's prescription template (plans/04-prescriptions §5.2): the
 * doctor's own, or any with `practitioners.manage`. Tenant-scoped client only.
 */
@Injectable()
export class PrescriptionTemplateService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly prescriberDetails: PrescriberDetailsService,
  ) {}

  /** The saved template, or the defaults with `version: 0`. */
  async getPrescriptionTemplate(profileId: string) {
    await this.prescriberDetails.findManageablePractitionerProfile(profileId);
    const storedTemplate = await this.db.prescriptionTemplate.findFirst({
      where: { practitionerProfileId: profileId },
    });
    return toTemplateResponse({
      profileId,
      storedTemplate,
      hasActiveSignature:
        await this.prescriberDetails.hasActiveSignature(profileId),
    });
  }

  /**
   * Replaces the template. `version: 0` creates it (refused when one exists);
   * otherwise the version must be the stored one. A save that changes nothing
   * keeps the version and writes no audit row.
   */
  async savePrescriptionTemplate({
    profileId,
    dto,
  }: {
    profileId: string;
    dto: SavePrescriptionTemplateDto;
  }) {
    await this.prescriberDetails.findManageablePractitionerProfile(profileId);
    const savingMembershipId = this.context.membershipId;
    if (!savingMembershipId) {
      throw new Error('No membership in the request context.');
    }
    const requestedSettings: PrescriptionTemplateSettings = {
      headerLines: dto.headerLines,
      footerNote: dto.footerNote ?? null,
      showClinicHours: dto.showClinicHours,
      embedSignature: dto.embedSignature,
      paperSize: dto.paperSize,
    };
    try {
      const savedTemplate = await this.db.$transaction(async (tx) => {
        const storedTemplate = await tx.prescriptionTemplate.findFirst({
          where: { practitionerProfileId: profileId },
        });
        if (dto.version === 0) {
          if (storedTemplate) throw new DomainError('VERSION_CONFLICT');
          const createdTemplate = await tx.prescriptionTemplate.create({
            data: {
              ...requestedSettings,
              tenantId: this.context.requireTenant(),
              practitionerProfileId: profileId,
              createdByMembershipId: savingMembershipId,
              updatedByMembershipId: savingMembershipId,
            },
          });
          await this.audit.recordAuditEntry(tx, {
            action: 'practitioner.prescription_template_saved',
            entityType: 'practitioner_profile',
            entityId: profileId,
            changedFields: Object.keys(requestedSettings).sort(),
          });
          return createdTemplate;
        }
        if (!storedTemplate || storedTemplate.version !== dto.version) {
          throw new DomainError('VERSION_CONFLICT');
        }
        const changedFields = changedFieldNames(storedTemplate, {
          ...requestedSettings,
        });
        if (changedFields.length === 0) return storedTemplate;
        const updatedTemplate = await updateWithVersion({
          id: storedTemplate.id,
          expectedVersion: dto.version,
          updateMatching: (where) =>
            tx.prescriptionTemplate.updateMany({
              where,
              data: {
                ...requestedSettings,
                updatedByMembershipId: savingMembershipId,
                version: { increment: 1 },
              },
            }),
          findCurrent: () =>
            tx.prescriptionTemplate.findUnique({
              where: { id: storedTemplate.id },
            }),
        });
        await this.audit.recordAuditEntry(tx, {
          action: 'practitioner.prescription_template_saved',
          entityType: 'practitioner_profile',
          entityId: profileId,
          changedFields,
        });
        return updatedTemplate;
      });
      return toTemplateResponse({
        profileId,
        storedTemplate: savedTemplate,
        hasActiveSignature:
          await this.prescriberDetails.hasActiveSignature(profileId),
      });
    } catch (error) {
      // Two first saves at once: the second meets the one-per-profile index.
      if (getPostgresErrorCode(error) === UNIQUE_VIOLATION_SQLSTATE) {
        throw new DomainError('VERSION_CONFLICT');
      }
      throw error;
    }
  }
}
