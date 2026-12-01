import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { RequestContext } from '../../../context/request-context.js';
import type { PrescriptionPaperSize } from '../../../generated/prisma/client.js';
import type { TenantModels } from '../../../prisma/tenant-prisma.service.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { PERMISSIONS } from '../../access-control/catalog.js';
import { formatClinicHoursLines } from './clinic-hours.js';

/** The template settings, without the bookkeeping columns. */
export interface PrescriptionTemplateSettings {
  headerLines: string[];
  footerNote: string | null;
  showClinicHours: boolean;
  embedSignature: boolean;
  paperSize: PrescriptionPaperSize;
}

/** A profile without a saved template prints with these (plans/04-prescriptions §4). */
export const PRESCRIPTION_TEMPLATE_DEFAULTS: PrescriptionTemplateSettings = {
  headerLines: [],
  footerNote: null,
  showClinicHours: false,
  embedSignature: true,
  paperSize: 'half_letter',
};

/**
 * What a prescription needs from the practitioners tables (plans/04-prescriptions
 * §11): the profile, the template (or its defaults), the doctor's hours at a
 * branch, and who may manage a doctor's prescription settings. Exported for
 * the encounters module, which reads the practitioner tables only through
 * this. Tenant-scoped client only.
 */
@Injectable()
export class PrescriberDetailsService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
  ) {}

  /**
   * A profile whose prescription settings the caller may see and change: their
   * own (with `encounters.sign`), or anyone's with `practitioners.manage`.
   * Unknown or another clinic's profile: `NOT_FOUND`.
   */
  async findManageablePractitionerProfile(profileId: string) {
    const profile = await this.db.practitionerProfile.findUnique({
      where: { id: profileId },
      select: { id: true, membershipId: true },
    });
    if (!profile) throw new DomainError('NOT_FOUND');
    const callerPermissions = this.context.permissions;
    const isCallersOwnSigningProfile =
      profile.membershipId === this.context.membershipId &&
      callerPermissions.has(PERMISSIONS.ENCOUNTERS_SIGN);
    if (
      !isCallersOwnSigningProfile &&
      !callerPermissions.has(PERMISSIONS.PRACTITIONERS_MANAGE)
    ) {
      throw new DomainError('NOT_PROFILE_OWNER');
    }
    return profile;
  }

  /**
   * The prescriber's profile, template (or the defaults) and, when the template
   * shows them, their hours at `branchId`. `db` is the caller's transaction
   * when it runs inside one (signing). The membership has a profile: starting
   * a consultation requires one, and profiles are never deleted.
   */
  async loadPrescriberDetails(
    db: Pick<TenantModels, 'practitionerProfile'>,
    { membershipId, branchId }: { membershipId: string; branchId: string },
  ) {
    const profile = await db.practitionerProfile.findFirstOrThrow({
      where: { membershipId },
      select: {
        displayName: true,
        specialization: true,
        prcLicenseNumber: true,
        ptrNumber: true,
        prescriptionTemplate: true,
        schedules: {
          where: { branchId },
          select: { weekday: true, startMinute: true, endMinute: true },
        },
      },
    });
    const template =
      profile.prescriptionTemplate ?? PRESCRIPTION_TEMPLATE_DEFAULTS;
    return {
      prescriber: {
        displayName: profile.displayName,
        specialization: profile.specialization,
        prcLicenseNumber: profile.prcLicenseNumber,
        ptrNumber: profile.ptrNumber,
      },
      template: {
        headerLines: template.headerLines,
        footerNote: template.footerNote,
        showClinicHours: template.showClinicHours,
        embedSignature: template.embedSignature,
        paperSize: template.paperSize,
      },
      clinicHoursLines: template.showClinicHours
        ? formatClinicHoursLines(profile.schedules)
        : [],
    };
  }
}
