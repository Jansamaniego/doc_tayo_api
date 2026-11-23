import type { ErrorCode } from '../../../common/errors/error-codes.js';
import type { MembershipStatus } from '../../../generated/prisma/client.js';

/** What a member-administration request does (plans/03 §6.1). */
export type MemberChange =
  | {
      kind: 'roles';
      /** The new role set contains `owner` and the target did not hold it. */
      grantsOwner: boolean;
      /** The new role set still contains `owner`. */
      keepsOwner: boolean;
    }
  | { kind: 'jobTitle' }
  | { kind: 'suspend' }
  | { kind: 'reactivate' }
  | { kind: 'remove' };

export interface MemberPolicyInput {
  actor: { membershipId: string; isOwner: boolean };
  target: { membershipId: string; status: MembershipStatus; isOwner: boolean };
  change: MemberChange;
  /** Active memberships holding `owner`, not counting the target. */
  otherActiveOwnersCount: number;
}

const STATUSES_ALLOWING_CHANGE: Record<
  MemberChange['kind'],
  readonly MembershipStatus[]
> = {
  roles: ['active', 'suspended'],
  jobTitle: ['active', 'suspended'],
  suspend: ['active'],
  reactivate: ['suspended'],
  remove: ['active', 'suspended'],
};

/**
 * The member-administration rules (plans/03 §7.1), as a pure function: the
 * service loads the facts, this decides. `null` means allowed.
 *
 * With the self rule in place an acting owner always counts as an active
 * owner, so `LAST_OWNER` is only reachable by concurrent changes; the service
 * re-reads the facts inside a serializable transaction, so this check sees
 * the state that commits.
 */
export function getMemberChangeErrorCode({
  actor,
  target,
  change,
  otherActiveOwnersCount,
}: MemberPolicyInput): ErrorCode | null {
  if (
    actor.membershipId === target.membershipId &&
    change.kind !== 'jobTitle'
  ) {
    return 'SELF_ACTION_FORBIDDEN';
  }
  if (!STATUSES_ALLOWING_CHANGE[change.kind].includes(target.status))
    return 'CONFLICT';

  const changeAffectsAnOwner =
    change.kind !== 'jobTitle' &&
    (target.isOwner || (change.kind === 'roles' && change.grantsOwner));
  if (changeAffectsAnOwner && !actor.isOwner) return 'OWNER_REQUIRED';

  const removesAnActiveOwner =
    target.isOwner &&
    target.status === 'active' &&
    (change.kind === 'suspend' ||
      change.kind === 'remove' ||
      (change.kind === 'roles' && !change.keepsOwner));
  if (removesAnActiveOwner && otherActiveOwnersCount < 1) return 'LAST_OWNER';

  return null;
}
