import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { RequestContext } from '../../../context/request-context.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService, changedFieldNames } from '../../audit/audit.service.js';
import type {
  CreatePractitionerProfileDto,
  UpdatePractitionerProfileDto,
} from '../dto/practitioner.dto.js';

/** A profile always travels with its week, ordered as a calendar reads. */
export const PROFILE_WITH_SCHEDULE = {
  schedules: {
    orderBy: [{ weekday: 'asc' }, { startMinute: 'asc' }],
  },
} satisfies Prisma.PractitionerProfileInclude;

/** Uses ONLY the tenant-scoped client; another clinic's profile is simply not found. */
@Injectable()
export class PractitionerProfilesService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
  ) {}

  async getPractitionerProfile(profileId: string) {
    const profile = await this.db.practitionerProfile.findUnique({
      where: { id: profileId },
      include: PROFILE_WITH_SCHEDULE,
    });
    if (!profile) throw new DomainError('NOT_FOUND');
    return profile;
  }

  /** Only an active member can be a practitioner, and only once (`CONFLICT_UNIQUE`). */
  createPractitionerProfile(dto: CreatePractitionerProfileDto) {
    const tenantId = this.context.requireTenant();
    return this.db.$transaction(async (tx) => {
      const membership = await tx.tenantMembership.findUnique({
        where: { id: dto.membershipId },
        select: { status: true, user: { select: { status: true } } },
      });
      if (!membership) throw new DomainError('NOT_FOUND');
      if (
        membership.status !== 'active' ||
        membership.user.status !== 'active'
      ) {
        throw new DomainError('CONFLICT');
      }
      const createdProfile = await tx.practitionerProfile.create({
        data: {
          tenantId,
          membershipId: dto.membershipId,
          displayName: dto.displayName,
          specialization: dto.specialization ?? null,
          prcLicenseNumber: dto.prcLicenseNumber ?? null,
          ptrNumber: dto.ptrNumber ?? null,
        },
        include: PROFILE_WITH_SCHEDULE,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'practitioner_profile.created',
        entityType: 'practitioner_profile',
        entityId: createdProfile.id,
        // Only what the caller sent: a validated body also carries the rest as undefined.
        changedFields: Object.entries(dto)
          .filter(([, value]) => value !== undefined)
          .map(([field]) => field)
          .sort(),
      });
      return createdProfile;
    });
  }

  updatePractitionerProfile({
    profileId,
    dto,
  }: {
    profileId: string;
    dto: UpdatePractitionerProfileDto;
  }) {
    const patch = Object.fromEntries(
      Object.entries(dto).filter(([, value]) => value !== undefined),
    );
    return this.db.$transaction(async (tx) => {
      const currentProfile = await tx.practitionerProfile.findUnique({
        where: { id: profileId },
        include: PROFILE_WITH_SCHEDULE,
      });
      if (!currentProfile) throw new DomainError('NOT_FOUND');
      const changedFields = changedFieldNames(currentProfile, patch);
      if (changedFields.length === 0) return currentProfile;
      const updatedProfile = await tx.practitionerProfile.update({
        where: { id: profileId },
        data: patch,
        include: PROFILE_WITH_SCHEDULE,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'practitioner_profile.updated',
        entityType: 'practitioner_profile',
        entityId: profileId,
        changedFields,
      });
      return updatedProfile;
    });
  }
}
