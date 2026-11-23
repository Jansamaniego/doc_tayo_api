import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { generateToken, hashToken } from '../../../common/security/token.js';
import { pageMeta } from '../../../common/dto/pagination.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { RequestContext } from '../../../context/request-context.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { MailQueue } from '../../mail/mail-queue.service.js';
import { TenantProfileService } from '../../tenants/tenant-profile.service.js';
import type {
  InvitationStatus,
  ListInvitationsQuery,
} from '../dto/invitation.dto.js';

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
/** Roles that can never be granted by invitation (owner transfer is Phase 4). */
const NOT_ASSIGNABLE_ROLE_KEYS = new Set(['owner']);

/**
 * Create and resend invitations. Uses ONLY the tenant-scoped client: the
 * tenant comes from the context, so another clinic's roles, members and
 * invitations are simply not visible (404). The email is queued in the same
 * transaction as the invitation, so it is sent if and only if the invitation
 * was saved.
 */
@Injectable()
export class InvitationsService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly mail: MailQueue,
    private readonly tenantProfile: TenantProfileService,
  ) {}

  async createInvitation(input: { email: string; roleId: string }) {
    const role = await this.db.role.findUnique({ where: { id: input.roleId } });
    if (!role) throw new DomainError('NOT_FOUND');
    if (NOT_ASSIGNABLE_ROLE_KEYS.has(role.key)) {
      throw new DomainError('ROLE_NOT_ASSIGNABLE');
    }
    const existingMembership = await this.db.tenantMembership.findFirst({
      where: { user: { email: input.email }, status: { not: 'removed' } },
      select: { id: true },
    });
    if (existingMembership) throw new DomainError('CONFLICT');

    const clinic = await this.tenantProfile.getTenantProfile();
    const actorMembershipId = this.context.membershipId!;
    const token = generateToken();
    const savedInvitation = await this.db.$transaction(async (tx) => {
      // A second OPEN invitation for the email violates the partial unique
      // index, which the error mapper turns into 409 CONFLICT_UNIQUE.
      const createdInvitation = await tx.invitation.create({
        data: {
          tenantId: this.context.requireTenant(),
          email: input.email,
          roleId: role.id,
          invitedByMembershipId: actorMembershipId,
          tokenHash: hashToken(token),
          expiresAt: new Date(this.clock.now().getTime() + INVITATION_TTL_MS),
        },
      });
      await this.mail.enqueue(tx.transaction, 'invitation', {
        to: input.email,
        token,
        clinicName: clinic.name,
        roleName: role.name,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'invitation.created',
        entityType: 'invitation',
        entityId: createdInvitation.id,
        changedFields: ['email', 'roleId'],
        actorMembershipId,
      });
      return createdInvitation;
    });
    this.mail.notify();
    return savedInvitation;
  }

  async listInvitations(query: ListInvitationsQuery) {
    const invitationFilter = this.filterByStatus(query.status);
    const [invitationRows, totalItems] = await Promise.all([
      this.db.invitation.findMany({
        where: invitationFilter,
        orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
        skip: (query.page - 1) * query.pageSize,
        take: query.pageSize,
        select: {
          id: true,
          email: true,
          roleId: true,
          expiresAt: true,
          createdAt: true,
          acceptedAt: true,
          revokedAt: true,
          role: { select: { id: true, key: true, name: true } },
          invitedBy: {
            select: { id: true, user: { select: { fullName: true } } },
          },
        },
      }),
      this.db.invitation.count({ where: invitationFilter }),
    ]);
    return {
      invitationRows,
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }

  /**
   * The emailed link stops working. An expired invitation may be revoked too:
   * it still holds the one-open-invitation-per-email slot until then.
   */
  async revokeInvitation(invitationId: string): Promise<void> {
    await this.db.$transaction(async (tx) => {
      const currentInvitation = await tx.invitation.findUnique({
        where: { id: invitationId },
        select: { acceptedAt: true, revokedAt: true },
      });
      if (!currentInvitation) throw new DomainError('NOT_FOUND');
      const { count } = await tx.invitation.updateMany({
        where: { id: invitationId, acceptedAt: null, revokedAt: null },
        data: { revokedAt: this.clock.now() },
      });
      if (count !== 1) throw new DomainError('CONFLICT');
      await this.audit.recordAuditEntry(tx, {
        action: 'invitation.revoked',
        entityType: 'invitation',
        entityId: invitationId,
        changedFields: ['revokedAt'],
        actorMembershipId: this.context.membershipId!,
      });
    });
  }

  private filterByStatus(
    status: InvitationStatus,
  ): Prisma.InvitationWhereInput {
    const now = this.clock.now();
    switch (status) {
      case 'accepted':
        return { acceptedAt: { not: null } };
      case 'revoked':
        return { acceptedAt: null, revokedAt: { not: null } };
      case 'expired':
        return { acceptedAt: null, revokedAt: null, expiresAt: { lte: now } };
      case 'pending':
        return { acceptedAt: null, revokedAt: null, expiresAt: { gt: now } };
    }
  }

  /** New token (the old link stops working), expiry reset, email queued again. */
  async resendInvitation(invitationId: string) {
    const currentInvitation = await this.db.invitation.findUnique({
      where: { id: invitationId },
    });
    if (!currentInvitation) throw new DomainError('NOT_FOUND');
    if (currentInvitation.acceptedAt || currentInvitation.revokedAt) {
      throw new DomainError('CONFLICT');
    }

    const [role, clinic] = await Promise.all([
      this.db.role.findUniqueOrThrow({
        where: { id: currentInvitation.roleId },
      }),
      this.tenantProfile.getTenantProfile(),
    ]);
    const actorMembershipId = this.context.membershipId!;
    const token = generateToken();
    const savedInvitation = await this.db.$transaction(async (tx) => {
      const resentInvitation = await tx.invitation.update({
        where: { id: invitationId },
        data: {
          tokenHash: hashToken(token),
          expiresAt: new Date(this.clock.now().getTime() + INVITATION_TTL_MS),
        },
      });
      await this.mail.enqueue(tx.transaction, 'invitation', {
        to: currentInvitation.email,
        token,
        clinicName: clinic.name,
        roleName: role.name,
      });
      await this.audit.recordAuditEntry(tx, {
        action: 'invitation.resent',
        entityType: 'invitation',
        entityId: invitationId,
        changedFields: ['tokenHash', 'expiresAt'],
        actorMembershipId,
      });
      return resentInvitation;
    });
    this.mail.notify();
    return savedInvitation;
  }
}
