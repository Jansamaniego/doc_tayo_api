import {
  type MemberChange,
  getMemberChangeErrorCode,
  type MemberPolicyInput,
} from './membership.policy.js';

const ACTOR = 'actor-membership';
const TARGET = 'target-membership';

function input(
  change: MemberChange,
  overrides: {
    actorIsOwner?: boolean;
    self?: boolean;
    targetStatus?: MemberPolicyInput['target']['status'];
    targetIsOwner?: boolean;
    otherActiveOwnersCount?: number;
  } = {},
): MemberPolicyInput {
  return {
    actor: {
      membershipId: ACTOR,
      isOwner: overrides.actorIsOwner ?? true,
    },
    target: {
      membershipId: overrides.self ? ACTOR : TARGET,
      status: overrides.targetStatus ?? 'active',
      isOwner: overrides.targetIsOwner ?? false,
    },
    change,
    otherActiveOwnersCount: overrides.otherActiveOwnersCount ?? 1,
  };
}

const roles = (grantsOwner: boolean, keepsOwner: boolean): MemberChange => ({
  kind: 'roles',
  grantsOwner,
  keepsOwner,
});

describe('getMemberChangeErrorCode (plans/03 §7.1)', () => {
  describe('allowed changes', () => {
    it.each<[string, MemberPolicyInput]>([
      ['owner changes a doctor’s roles', input(roles(false, false))],
      [
        'admin changes a doctor’s roles',
        input(roles(false, false), { actorIsOwner: false }),
      ],
      [
        'admin suspends a doctor',
        input({ kind: 'suspend' }, { actorIsOwner: false }),
      ],
      [
        'admin removes a suspended doctor',
        input(
          { kind: 'remove' },
          { actorIsOwner: false, targetStatus: 'suspended' },
        ),
      ],
      [
        'admin reactivates a suspended doctor',
        input(
          { kind: 'reactivate' },
          { actorIsOwner: false, targetStatus: 'suspended' },
        ),
      ],
      ['owner grants owner', input(roles(true, true))],
      [
        'owner demotes another owner while one more owner stays',
        input(roles(false, false), {
          targetIsOwner: true,
          otherActiveOwnersCount: 1,
        }),
      ],
      [
        'owner suspends another owner while one more owner stays',
        input({ kind: 'suspend' }, { targetIsOwner: true }),
      ],
      [
        'owner keeps the owner role on an owner and adds another role',
        input(roles(false, true), {
          targetIsOwner: true,
          otherActiveOwnersCount: 0,
        }),
      ],
      [
        'anyone with the permission edits their own job title',
        input({ kind: 'jobTitle' }, { self: true, actorIsOwner: false }),
      ],
      [
        'admin edits an owner’s job title',
        input(
          { kind: 'jobTitle' },
          { actorIsOwner: false, targetIsOwner: true },
        ),
      ],
      [
        'owner reactivates a suspended owner even when no other owner is active',
        input(
          { kind: 'reactivate' },
          {
            targetIsOwner: true,
            targetStatus: 'suspended',
            otherActiveOwnersCount: 0,
          },
        ),
      ],
    ])('%s', (_name, value) => {
      expect(getMemberChangeErrorCode(value)).toBeNull();
    });
  });

  describe('own membership (D5)', () => {
    it.each<MemberChange>([
      roles(false, false),
      roles(true, true),
      { kind: 'suspend' },
      { kind: 'remove' },
      { kind: 'reactivate' },
    ])('refuses %o on yourself', (change) => {
      expect(getMemberChangeErrorCode(input(change, { self: true }))).toBe(
        'SELF_ACTION_FORBIDDEN',
      );
    });
  });

  describe('owner-only changes', () => {
    it.each<[string, MemberPolicyInput]>([
      ['admin grants owner', input(roles(true, true), { actorIsOwner: false })],
      [
        'admin demotes an owner',
        input(roles(false, false), {
          actorIsOwner: false,
          targetIsOwner: true,
        }),
      ],
      [
        'admin changes an owner’s other roles',
        input(roles(false, true), { actorIsOwner: false, targetIsOwner: true }),
      ],
      [
        'admin suspends an owner',
        input(
          { kind: 'suspend' },
          { actorIsOwner: false, targetIsOwner: true },
        ),
      ],
      [
        'admin removes an owner',
        input({ kind: 'remove' }, { actorIsOwner: false, targetIsOwner: true }),
      ],
      [
        'admin reactivates an owner',
        input(
          { kind: 'reactivate' },
          {
            actorIsOwner: false,
            targetIsOwner: true,
            targetStatus: 'suspended',
          },
        ),
      ],
    ])('%s -> OWNER_REQUIRED', (_name, value) => {
      expect(getMemberChangeErrorCode(value)).toBe('OWNER_REQUIRED');
    });
  });

  describe('last active owner', () => {
    it.each<[string, MemberChange]>([
      ['demoted', roles(false, false)],
      ['suspended', { kind: 'suspend' }],
      ['removed', { kind: 'remove' }],
    ])('cannot be %s', (_name, change) => {
      expect(
        getMemberChangeErrorCode(
          input(change, { targetIsOwner: true, otherActiveOwnersCount: 0 }),
        ),
      ).toBe('LAST_OWNER');
    });

    it('a suspended owner does not count as the active one (removing them is allowed)', () => {
      expect(
        getMemberChangeErrorCode(
          input(
            { kind: 'remove' },
            {
              targetIsOwner: true,
              targetStatus: 'suspended',
              otherActiveOwnersCount: 0,
            },
          ),
        ),
      ).toBeNull();
    });
  });

  describe('state transitions', () => {
    it.each<[MemberPolicyInput['target']['status'], MemberChange]>([
      ['suspended', { kind: 'suspend' }],
      ['active', { kind: 'reactivate' }],
      ['removed', { kind: 'reactivate' }],
      ['removed', { kind: 'suspend' }],
      ['removed', { kind: 'remove' }],
      ['removed', roles(false, false)],
      ['removed', { kind: 'jobTitle' }],
      ['invited', { kind: 'suspend' }],
      ['invited', roles(false, false)],
    ])('a %s member cannot get %o', (status, change) => {
      expect(
        getMemberChangeErrorCode(input(change, { targetStatus: status })),
      ).toBe('CONFLICT');
    });
  });
});
