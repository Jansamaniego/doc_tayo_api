/**
 * Code is the source of truth for permissions and system-role templates.
 * Rows in `permissions` are inserted by the migration that introduces a key;
 * a test asserts the table equals this catalog. See docs/authorization.md.
 */
export const PERMISSIONS = {
  TENANT_READ: 'tenant.read',
  TENANT_SETTINGS_MANAGE: 'tenant.settings.manage',
  BRANCHES_READ: 'branches.read',
  BRANCHES_MANAGE: 'branches.manage',
  MEMBERS_INVITE: 'members.invite',
  MEMBERS_READ: 'members.read',
  MEMBERS_MANAGE: 'members.manage',
  // Clinical (Phase 5, plans/04 §5)
  PATIENTS_READ: 'patients.read',
  PATIENTS_MANAGE: 'patients.manage',
  DIRECTORY_READ: 'directory.read',
  PRACTITIONERS_MANAGE: 'practitioners.manage',
  SERVICES_READ: 'services.read',
  SERVICES_MANAGE: 'services.manage',
  APPOINTMENTS_READ: 'appointments.read',
  APPOINTMENTS_MANAGE: 'appointments.manage',
  ENCOUNTERS_READ: 'encounters.read',
  ENCOUNTERS_INTAKE: 'encounters.intake',
  ENCOUNTERS_DOCUMENT: 'encounters.document',
  ENCOUNTERS_SIGN: 'encounters.sign',
  REFERENCE_READ: 'reference.read',
} as const;

export type PermissionKey = (typeof PERMISSIONS)[keyof typeof PERMISSIONS];

export const PERMISSION_KEYS: readonly PermissionKey[] =
  Object.values(PERMISSIONS);

export const PERMISSION_DESCRIPTIONS: Record<PermissionKey, string> = {
  'tenant.read': 'View the clinic profile',
  'tenant.settings.manage': 'Edit clinic settings',
  'branches.read': 'View branches',
  'branches.manage': 'Create and edit branches',
  'members.invite': 'Invite staff to the clinic',
  'members.read': 'View staff, invitations and roles',
  'members.manage': 'Change staff roles and suspend or remove staff',
  'patients.read': 'View and search patients',
  'patients.manage': 'Register, edit and archive patients',
  'directory.read': 'View the staff directory and doctor availability',
  'practitioners.manage': 'Manage doctor profiles and schedules',
  'services.read': 'View the services catalog',
  'services.manage': 'Create and edit services',
  'appointments.read': 'View appointments',
  'appointments.manage': 'Book, move, cancel and check in appointments',
  'encounters.read': 'Read consultations and medical records',
  'encounters.intake':
    'Start consultations, record complaints and vital signs, and record the allergies, medications and history a patient reports',
  'encounters.document':
    'Write consultation notes, diagnoses and prescriptions, record conditions, and take entries off the clinical summary',
  'encounters.sign': 'Sign, amend and void consultations',
  'reference.read': 'Look up reference data such as ICD-10 codes',
};

export interface RoleTemplate {
  key: string;
  name: string;
  permissions: readonly PermissionKey[];
}

/** What every clinic role may do with the clinic itself. */
const CLINIC_READ_ACCESS: readonly PermissionKey[] = [
  PERMISSIONS.TENANT_READ,
  PERMISSIONS.BRANCHES_READ,
];

/** Front-desk work that every role in the clinic shares. */
const FRONT_DESK_ACCESS: readonly PermissionKey[] = [
  PERMISSIONS.PATIENTS_READ,
  PERMISSIONS.PATIENTS_MANAGE,
  PERMISSIONS.DIRECTORY_READ,
  PERMISSIONS.SERVICES_READ,
  PERMISSIONS.APPOINTMENTS_READ,
  PERMISSIONS.APPOINTMENTS_MANAGE,
  PERMISSIONS.REFERENCE_READ,
];

/**
 * Medical records go to clinical roles only (plans/04 D2). Owners, clinic
 * admins and receptionists never hold these; a doctor who also owns the clinic
 * holds both roles (a membership has one to five roles).
 */
const MEDICAL_RECORD_PERMISSIONS: readonly PermissionKey[] = [
  PERMISSIONS.ENCOUNTERS_READ,
  PERMISSIONS.ENCOUNTERS_INTAKE,
  PERMISSIONS.ENCOUNTERS_DOCUMENT,
  PERMISSIONS.ENCOUNTERS_SIGN,
];

const ADMINISTRATION_ACCESS: readonly PermissionKey[] = PERMISSION_KEYS.filter(
  (permission) => !MEDICAL_RECORD_PERMISSIONS.includes(permission),
);

export const ROLE_TEMPLATES: readonly RoleTemplate[] = [
  { key: 'owner', name: 'Owner', permissions: ADMINISTRATION_ACCESS },
  {
    key: 'clinic_admin',
    name: 'Clinic Admin',
    permissions: ADMINISTRATION_ACCESS,
  },
  {
    key: 'doctor',
    name: 'Doctor',
    permissions: [
      ...CLINIC_READ_ACCESS,
      ...FRONT_DESK_ACCESS,
      ...MEDICAL_RECORD_PERMISSIONS,
    ],
  },
  {
    key: 'nurse',
    name: 'Nurse',
    permissions: [
      ...CLINIC_READ_ACCESS,
      ...FRONT_DESK_ACCESS,
      PERMISSIONS.ENCOUNTERS_READ,
      PERMISSIONS.ENCOUNTERS_INTAKE,
    ],
  },
  {
    key: 'receptionist',
    name: 'Receptionist',
    permissions: [...CLINIC_READ_ACCESS, ...FRONT_DESK_ACCESS],
  },
];
