import { Injectable } from '@nestjs/common';
import { DomainError } from '../../common/errors/domain-error.js';
import { Clock } from '../../common/security/clock.js';
import { RequestContext } from '../../context/request-context.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import type { PlatformRole } from '../../generated/prisma/client.js';
import { AuditService } from '../audit/audit.service.js';
import { SessionService } from '../auth/session/session.service.js';
import { MembershipResolver } from '../tenancy/membership-resolver.js';
import { tenantAccessError } from '../tenancy/tenant-access.js';
import {
  UserMembershipsService,
  type UserMembership,
} from '../tenancy/user-memberships.service.js';

export interface MeProfile {
  id: string;
  email: string;
  fullName: string;
  emailVerifiedAt: Date | null;
  passwordChangedAt: Date | null;
  /** Whether the frontend shows the platform-admin tabs (`/admin/*`). */
  platformRole: PlatformRole;
  activeTenantId: string | null;
  /** Effective permissions in the active tenant (empty when none or not active). */
  permissions: string[];
  /** The caller's own membership in the active tenant when it is active, else null. */
  membershipId: string | null;
  /** The caller's own active practitioner profile in the active tenant, else null. */
  practitionerProfileId: string | null;
}

export interface SessionSummary {
  id: string;
  createdAt: Date;
  lastUsedAt: Date;
  userAgent: string | null;
  ip: string | null;
  current: boolean;
}

/** The signed-in user's own account (global identity, never tenant data). */
@Injectable()
export class MeService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly context: RequestContext,
    private readonly resolver: MembershipResolver,
    private readonly memberships: UserMembershipsService,
    private readonly sessions: SessionService,
    private readonly audit: AuditService,
  ) {}

  async getProfile(): Promise<MeProfile> {
    const userId = this.context.requireUser();
    const user = await this.prisma.user.findUniqueOrThrow({
      where: { id: userId },
      select: {
        id: true,
        email: true,
        fullName: true,
        emailVerifiedAt: true,
        passwordChangedAt: true,
        platformRole: true,
      },
    });
    const activeTenantId = this.context.activeTenantId ?? null;
    let permissions: string[] = [];
    let membershipId: string | null = null;
    let practitionerProfileId: string | null = null;
    if (activeTenantId) {
      const membership = await this.resolver.resolveMembership(
        activeTenantId,
        userId,
      );
      if (membership && tenantAccessError(membership) === null) {
        permissions = [...membership.permissions].sort();
        membershipId = membership.membershipId;
        const ownProfile = await this.prisma.practitionerProfile.findFirst({
          where: {
            tenantId: activeTenantId,
            membershipId: membership.membershipId,
            isActive: true,
          },
          select: { id: true },
        });
        practitionerProfileId = ownProfile?.id ?? null;
      }
    }
    return {
      ...user,
      activeTenantId,
      permissions,
      membershipId,
      practitionerProfileId,
    };
  }

  async updateProfile({ fullName }: { fullName: string }): Promise<MeProfile> {
    const userId = this.context.requireUser();
    await this.prisma.$transaction(async (tx) => {
      await tx.user.update({ where: { id: userId }, data: { fullName } });
      await this.audit.recordAccountEvent(tx, {
        action: 'user.profile_updated',
        userId,
      });
    });
    return this.getProfile();
  }

  listMemberships(): Promise<UserMembership[]> {
    return this.memberships.listUserMemberships(this.context.requireUser());
  }

  async listSessions(): Promise<SessionSummary[]> {
    const now = this.clock.now();
    const sessionRows = await this.prisma.session.findMany({
      where: {
        userId: this.context.requireUser(),
        revokedAt: null,
        idleExpiresAt: { gt: now },
        absoluteExpiresAt: { gt: now },
      },
      select: {
        id: true,
        createdAt: true,
        lastUsedAt: true,
        userAgent: true,
        ip: true,
      },
      orderBy: [{ lastUsedAt: 'desc' }, { id: 'desc' }],
    });
    const currentSessionId = this.context.sessionId;
    return sessionRows.map((sessionRow) => ({
      ...sessionRow,
      current: sessionRow.id === currentSessionId,
    }));
  }

  /** Revokes one of the CALLER's sessions; anyone else's is a plain 404. */
  async revokeSession(sessionId: string): Promise<void> {
    const userId = this.context.requireUser();
    await this.prisma.$transaction(async (tx) => {
      const own = await tx.session.findFirst({
        where: { id: sessionId, userId, revokedAt: null },
        select: { id: true },
      });
      if (!own) throw new DomainError('NOT_FOUND');
      await this.sessions.revoke(tx, { sessionId, reason: 'logout' });
      await this.audit.recordAccountEvent(tx, {
        action: 'auth.session_revoked',
        userId,
        entityType: 'session',
        entityId: sessionId,
      });
    });
  }
}
