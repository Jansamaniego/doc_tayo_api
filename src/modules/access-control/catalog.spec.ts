import { PERMISSIONS, ROLE_TEMPLATES } from './catalog.js';

const holders = (permission: string) =>
  ROLE_TEMPLATES.filter((role) =>
    (role.permissions as readonly string[]).includes(permission),
  ).map((role) => role.key);

describe('permission catalog and role templates (plans/03 §5)', () => {
  it.each(['members.read', 'members.manage', 'members.invite'])(
    '%s is held by owner and clinic_admin only',
    (permission) => {
      expect(Object.values(PERMISSIONS)).toContain(permission);
      expect(holders(permission)).toEqual(['owner', 'clinic_admin']);
    },
  );

  it('owner and clinic_admin hold every permission', () => {
    for (const key of ['owner', 'clinic_admin']) {
      const role = ROLE_TEMPLATES.find((r) => r.key === key)!;
      expect([...role.permissions].sort()).toEqual(
        Object.values(PERMISSIONS).sort(),
      );
    }
  });
});
