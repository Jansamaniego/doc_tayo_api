import {
  PERMISSION_DESCRIPTIONS,
  PERMISSION_KEYS,
  PERMISSIONS,
  ROLE_TEMPLATES,
} from './catalog.js';

const holders = (permission: string) =>
  ROLE_TEMPLATES.filter((role) =>
    (role.permissions as readonly string[]).includes(permission),
  ).map((role) => role.key);

const permissionsOf = (roleKey: string): string[] =>
  [...ROLE_TEMPLATES.find((role) => role.key === roleKey)!.permissions].sort();

/**
 * Pinned independently of catalog.ts: plans/04-core-clinic-apis.md §5 (D2).
 * Clinical data goes to clinical roles only; a doctor who also owns the clinic
 * holds both roles (a membership has 1-5 roles).
 */
const CLINICAL_PERMISSION_HOLDERS: Record<string, string[]> = {
  'patients.read': ['owner', 'clinic_admin', 'doctor', 'nurse', 'receptionist'],
  'patients.manage': [
    'owner',
    'clinic_admin',
    'doctor',
    'nurse',
    'receptionist',
  ],
  'directory.read': [
    'owner',
    'clinic_admin',
    'doctor',
    'nurse',
    'receptionist',
  ],
  'practitioners.manage': ['owner', 'clinic_admin'],
  'services.read': ['owner', 'clinic_admin', 'doctor', 'nurse', 'receptionist'],
  'services.manage': ['owner', 'clinic_admin'],
  'appointments.read': [
    'owner',
    'clinic_admin',
    'doctor',
    'nurse',
    'receptionist',
  ],
  'appointments.manage': [
    'owner',
    'clinic_admin',
    'doctor',
    'nurse',
    'receptionist',
  ],
  'encounters.read': ['doctor', 'nurse'],
  'encounters.intake': ['doctor', 'nurse'],
  'encounters.document': ['doctor'],
  'encounters.sign': ['doctor'],
  'reference.read': [
    'owner',
    'clinic_admin',
    'doctor',
    'nurse',
    'receptionist',
  ],
};

describe('permission catalog and role templates (plans/03 §5, plans/04 §5)', () => {
  it.each(['members.read', 'members.manage', 'members.invite'])(
    '%s is held by owner and clinic_admin only',
    (permission) => {
      expect(Object.values(PERMISSIONS)).toContain(permission);
      expect(holders(permission)).toEqual(['owner', 'clinic_admin']);
    },
  );

  it('the catalog is the seven earlier keys plus the thirteen clinical keys', () => {
    expect(PERMISSION_KEYS).toHaveLength(7 + 13);
    expect(new Set(PERMISSION_KEYS).size).toBe(PERMISSION_KEYS.length);
    for (const key of Object.keys(CLINICAL_PERMISSION_HOLDERS)) {
      expect(PERMISSION_KEYS).toContain(key);
    }
  });

  it.each(Object.entries(CLINICAL_PERMISSION_HOLDERS))(
    '%s is held by exactly %j',
    (permission, expectedHolders) => {
      expect(holders(permission).sort()).toEqual([...expectedHolders].sort());
    },
  );

  it('every key has a description', () => {
    for (const key of PERMISSION_KEYS) {
      expect(PERMISSION_DESCRIPTIONS[key].length).toBeGreaterThan(0);
    }
  });

  it('owner and clinic_admin hold every permission except the medical-record ones (D2)', () => {
    const medicalRecordKeys = PERMISSION_KEYS.filter((key) =>
      key.startsWith('encounters.'),
    );
    expect(medicalRecordKeys).toHaveLength(4);
    for (const key of ['owner', 'clinic_admin']) {
      expect(permissionsOf(key)).toEqual(
        PERMISSION_KEYS.filter(
          (permission) => !medicalRecordKeys.includes(permission),
        ).sort(),
      );
    }
  });

  it('reception holds no medical-record permission', () => {
    expect(
      permissionsOf('receptionist').filter((key) =>
        key.startsWith('encounters.'),
      ),
    ).toEqual([]);
  });

  it('nurse reads and records intake but cannot document or sign; doctor does everything', () => {
    expect(permissionsOf('nurse')).toContain('encounters.intake');
    expect(permissionsOf('nurse')).not.toContain('encounters.document');
    expect(permissionsOf('nurse')).not.toContain('encounters.sign');
    for (const key of [
      'encounters.read',
      'encounters.intake',
      'encounters.document',
      'encounters.sign',
    ]) {
      expect(permissionsOf('doctor')).toContain(key);
    }
  });

  it('every role keeps the earlier read access to the clinic and its branches', () => {
    for (const role of ROLE_TEMPLATES) {
      expect(role.permissions).toContain('tenant.read');
      expect(role.permissions).toContain('branches.read');
    }
  });

  it('only owner and clinic_admin manage staff, branches and settings; clinical roles do not', () => {
    for (const key of ['doctor', 'nurse', 'receptionist']) {
      const permissions = permissionsOf(key);
      for (const forbidden of [
        'members.read',
        'members.manage',
        'members.invite',
        'branches.manage',
        'tenant.settings.manage',
        'practitioners.manage',
        'services.manage',
      ]) {
        expect(permissions).not.toContain(forbidden);
      }
    }
  });
});
