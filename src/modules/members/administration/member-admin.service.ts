import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { RequestContext } from '../../../context/request-context.js';
import type { MembershipStatus } from '../../../generated/prisma/client.js';
import {
  TenantPrismaService,
  type TenantTransaction,
} from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { SessionService } from '../../auth/session/session.service.js';
import {
  MEMBER_SELECT,
  toMemberResponse,
  type UpdateMemberDto,
} from '../dto/member.dto.js';
import {
  type MemberChange,
  getMemberChangeErrorCode,
} from './membership.policy.js';

const OWNER_ROLE_KEY = 'owner';
/** Attempts before a serialization conflict is reported as 409 CONFLICT. */
const MAX_SERIALIZATION_ATTEMPTS = 3;

type StatusAction = 'suspend' | 'reactivate' | 'remove';
const STATUS_ACTIONS: Record<
  StatusAction,
  { newStatus: MembershipStatus; auditAction: string }
> = {
  suspend: { newStatus: 'suspended', auditAction: 'member.suspended' },
  reactivate: { newStatus: 'active', auditAction: 'member.reactivated' },
  remove: { newStatus: 'removed', auditAction: 'member.removed' },
};

/**
 * PostgreSQL aborted a serializable transaction (40001). Prisma 7 with the pg
 * adapter reports it either as P2034 or as a raw DriverAdapterError whose
 * cause carries the SQLSTATE (plans/03 §17a).
 */
function isSerializationFailure(error: unknown): boolean {
  const errorShape = error as {
    code?: string;
    cause?: { originalCode?: string };
  };
  return (
    errorShape?.code === 'P2034' || errorShape?.cause?.originalCode === '40001'
  );
}

/**
 * Role, job-title and status changes of the active clinic's members. Every
 * change re-reads the policy facts and applies the policy inside a SERIALIZABLE
 * transaction: two owners demoting each other at once would otherwise both
 * see "one other owner" and leave none (measured in the M1 spike).
 */
@Injectable()
export class MemberAdminService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly sessions: SessionService,
  ) {}

  async updateMember(targetMembershipId: string, dto: UpdateMemberDto) {
    const updatedMembershipRow = await this.runInSerializableTransaction(
      async (tx) => {
        const policyFacts = await this.loadPolicyFacts(tx, targetMembershipId);
        if (dto.roleIds) {
          const requestedRoles = await tx.role.findMany({
            where: { id: { in: dto.roleIds } },
            select: { id: true, key: true },
          });
          if (requestedRoles.length !== dto.roleIds.length) {
            throw new DomainError('NOT_FOUND');
          }
          const requestedRolesIncludeOwner = requestedRoles.some(
            (role) => role.key === OWNER_ROLE_KEY,
          );
          this.assertChangeAllowed(policyFacts, {
            kind: 'roles',
            keepsOwner: requestedRolesIncludeOwner,
            grantsOwner:
              requestedRolesIncludeOwner && !policyFacts.target.isOwner,
          });
          const currentRoleIds = new Set(policyFacts.currentRoleIds);
          const rolesChanged =
            currentRoleIds.size !== requestedRoles.length ||
            requestedRoles.some((role) => !currentRoleIds.has(role.id));
          if (rolesChanged) {
            await tx.membershipRole.deleteMany({
              where: { membershipId: targetMembershipId },
            });
            await tx.membershipRole.createMany({
              data: requestedRoles.map((role) => ({
                tenantId: this.context.requireTenant(),
                membershipId: targetMembershipId,
                roleId: role.id,
              })),
            });
            await this.recordAuditEntry(
              tx,
              targetMembershipId,
              'member.roles_changed',
              ['roles'],
            );
          }
        }
        if (dto.jobTitle !== undefined) {
          this.assertChangeAllowed(policyFacts, { kind: 'jobTitle' });
          if (dto.jobTitle !== policyFacts.currentJobTitle) {
            await tx.tenantMembership.update({
              where: { id: targetMembershipId },
              data: { jobTitle: dto.jobTitle },
            });
            await this.recordAuditEntry(
              tx,
              targetMembershipId,
              'member.updated',
              ['jobTitle'],
            );
          }
        }
        return tx.tenantMembership.findUniqueOrThrow({
          where: { id: targetMembershipId },
          select: MEMBER_SELECT,
        });
      },
    );
    return toMemberResponse(updatedMembershipRow);
  }

  async changeMemberStatus(targetMembershipId: string, action: StatusAction) {
    const { newStatus, auditAction } = STATUS_ACTIONS[action];
    const targetUserId = await this.runInSerializableTransaction(async (tx) => {
      const policyFacts = await this.loadPolicyFacts(tx, targetMembershipId);
      this.assertChangeAllowed(policyFacts, { kind: action });
      await tx.tenantMembership.update({
        where: { id: targetMembershipId },
        data: {
          status: newStatus,
          ...(action === 'remove' && { removedAt: this.clock.now() }),
          ...(action === 'reactivate' && { removedAt: null }),
        },
      });
      await this.recordAuditEntry(tx, targetMembershipId, auditAction, [
        'status',
      ]);
      return policyFacts.targetUserId;
    });
    if (newStatus !== 'active') {
      // After commit: TenantGuard already denies them (plans/03 D6).
      await this.sessions.clearActiveTenant({
        userId: targetUserId,
        tenantId: this.context.requireTenant(),
      });
    }
  }

  /** What the policy needs, read inside the transaction. */
  private async loadPolicyFacts(
    tx: TenantTransaction,
    targetMembershipId: string,
  ) {
    const target = await tx.tenantMembership.findUnique({
      where: { id: targetMembershipId },
      select: {
        id: true,
        userId: true,
        status: true,
        jobTitle: true,
        roles: { select: { roleId: true, role: { select: { key: true } } } },
      },
    });
    if (!target) throw new DomainError('NOT_FOUND');
    const actorMembershipId = this.context.membershipId!;
    const [isActorAnOwner, otherActiveOwnersCount] = await Promise.all([
      tx.membershipRole
        .count({
          where: {
            membershipId: actorMembershipId,
            role: { key: OWNER_ROLE_KEY },
          },
        })
        .then((ownerLinks) => ownerLinks > 0),
      tx.membershipRole.count({
        where: {
          role: { key: OWNER_ROLE_KEY },
          membershipId: { not: targetMembershipId },
          membership: { status: 'active' },
        },
      }),
    ]);
    return {
      targetUserId: target.userId,
      currentJobTitle: target.jobTitle,
      currentRoleIds: target.roles.map(
        (membershipRole) => membershipRole.roleId,
      ),
      otherActiveOwnersCount,
      actor: { membershipId: actorMembershipId, isOwner: isActorAnOwner },
      target: {
        membershipId: target.id,
        status: target.status,
        isOwner: target.roles.some(
          (membershipRole) => membershipRole.role.key === OWNER_ROLE_KEY,
        ),
      },
    };
  }

  private assertChangeAllowed(
    policyFacts: Awaited<ReturnType<MemberAdminService['loadPolicyFacts']>>,
    change: MemberChange,
  ): void {
    const code = getMemberChangeErrorCode({ ...policyFacts, change });
    if (code) throw new DomainError(code);
  }

  private recordAuditEntry(
    tx: TenantTransaction,
    membershipId: string,
    action: string,
    changedFields: string[],
  ) {
    return this.audit.recordAuditEntry(tx, {
      action,
      entityType: 'tenant_membership',
      entityId: membershipId,
      changedFields,
      actorMembershipId: this.context.membershipId!,
    });
  }

  private async runInSerializableTransaction<T>(
    transactionBody: (tx: TenantTransaction) => Promise<T>,
  ): Promise<T> {
    for (let attempt = 1; ; attempt++) {
      try {
        return await this.db.$transaction(transactionBody, {
          isolationLevel: 'Serializable',
        });
      } catch (error) {
        if (!isSerializationFailure(error)) throw error;
        if (attempt >= MAX_SERIALIZATION_ATTEMPTS)
          throw new DomainError('CONFLICT');
      }
    }
  }
}
