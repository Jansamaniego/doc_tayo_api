import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  PERMISSION_DESCRIPTIONS,
  PERMISSION_KEYS,
  type PermissionKey,
  ROLE_TEMPLATES,
} from '../src/modules/access-control/catalog.js';
import { DEFAULT_SERVICE } from '../src/modules/service-catalog/default-service.js';
import {
  createAppClient,
  createOwnerClient,
  raw,
  resetTenancyData,
} from './support/db.js';
import { seedClinic } from './support/tenancy-fixtures.js';

const MIGRATIONS_DIR = 'prisma/migrations';

/** The medical-record permissions (plans/04 §5, D2): clinical roles only. */
const MEDICAL_RECORD_KEYS = PERMISSION_KEYS.filter((key) =>
  key.startsWith('encounters.'),
);

/** Reads one migration's SQL as a list of statements (these files hold no function bodies). */
function statementsOf(migrationNameSuffix: string): string[] {
  const directory = readdirSync(MIGRATIONS_DIR).find((name) =>
    name.endsWith(migrationNameSuffix),
  );
  if (!directory) throw new Error(`No migration named *${migrationNameSuffix}`);
  const sql = readFileSync(
    join(MIGRATIONS_DIR, directory, 'migration.sql'),
    'utf8',
  )
    .split('\n')
    .filter((line) => !line.trim().startsWith('--'))
    .join('\n');
  return sql
    .split(/;\s*(?:\n|$)/)
    .map((statement) => statement.trim())
    .filter(Boolean);
}

/** Clinical schema, sub-phase 5.0 (plans/04 §4.3, §5, §12.1), real PostgreSQL. */
describe('clinical schema foundations (real PostgreSQL)', () => {
  let owner: PrismaClient;
  let app: PrismaClient;

  beforeAll(() => {
    owner = createOwnerClient();
    app = createAppClient();
  });
  afterAll(async () => {
    await owner.$disconnect();
    await app.$disconnect();
  });
  beforeEach(() => resetTenancyData(owner));

  describe('extensions and the accent-free name function', () => {
    it('pg_trgm, btree_gist and unaccent are installed', async () => {
      const rows = await owner.$queryRawUnsafe<{ extname: string }[]>(
        `SELECT extname FROM pg_extension`,
      );
      const installed = rows.map((row) => row.extname);
      expect(installed).toEqual(
        expect.arrayContaining(['pg_trgm', 'btree_gist', 'unaccent']),
      );
    });

    it('immutable_unaccent removes accents and is declared IMMUTABLE (usable in a generated column)', async () => {
      const [result] = await app.$queryRawUnsafe<{ plain: string }[]>(
        `SELECT immutable_unaccent('José Peña Ñandú') AS plain`,
      );
      expect(result!.plain).toBe('Jose Pena Nandu');

      const [meta] = await owner.$queryRawUnsafe<
        { volatility: string; strict: boolean }[]
      >(
        `SELECT provolatile::text AS volatility, proisstrict AS strict FROM pg_proc WHERE proname = 'immutable_unaccent'`,
      );
      expect(meta).toEqual({ volatility: 'i', strict: true });

      // One transaction = one connection, so the temporary table is still there.
      const probe = await owner.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(
          `CREATE TEMP TABLE accent_probe (name text, plain text GENERATED ALWAYS AS (lower(immutable_unaccent(name))) STORED) ON COMMIT DROP`,
        );
        await tx.$executeRawUnsafe(
          `INSERT INTO accent_probe (name) VALUES ('JOSÉ')`,
        );
        return tx.$queryRawUnsafe<{ plain: string }[]>(
          `SELECT plain FROM accent_probe`,
        );
      });
      expect(probe[0]!.plain).toBe('jose');
    });

    it('trigram similarity finds a misspelled, unaccented name', async () => {
      const [row] = await app.$queryRawUnsafe<{ matches: boolean }[]>(
        `SELECT lower(immutable_unaccent('Maria Peña')) % 'mria pena' AS matches`,
      );
      expect(row!.matches).toBe(true);
    });

    it('a composite tenant + trigram GiST index can be built (btree_gist, spike S4)', async () => {
      await expect(
        owner.$transaction(async (tx) => {
          await tx.$executeRawUnsafe(
            `CREATE TEMP TABLE index_probe (tenant_id uuid, search_name text) ON COMMIT DROP`,
          );
          await tx.$executeRawUnsafe(
            `CREATE INDEX ON index_probe USING gist (tenant_id, search_name gist_trgm_ops)`,
          );
        }),
      ).resolves.toBeUndefined();
    });
  });

  describe('idempotency_keys (plans/04 §4.1, §7.5)', () => {
    const LOCK = (key: string) =>
      `INSERT INTO idempotency_keys (key, owner, fingerprint, expires_at) VALUES ('${key}', gen_random_uuid(), 'fp', now() + interval '1 minute')`;

    beforeEach(() => owner.$executeRawUnsafe(`TRUNCATE idempotency_keys`));

    it('the runtime role can insert, read, update and delete records', async () => {
      await app.$executeRawUnsafe(LOCK('k1'));
      expect(
        await app.$queryRawUnsafe(`SELECT key FROM idempotency_keys`),
      ).toHaveLength(1);
      await expect(
        app.$executeRawUnsafe(
          `UPDATE idempotency_keys SET expires_at = now() WHERE key = 'k1'`,
        ),
      ).resolves.toBe(1);
      await expect(
        app.$executeRawUnsafe(`DELETE FROM idempotency_keys WHERE key = 'k1'`),
      ).resolves.toBe(1);
    });

    it('a key is unique', async () => {
      await app.$executeRawUnsafe(LOCK('k1'));
      await expect(app.$executeRawUnsafe(LOCK('k1'))).rejects.toThrow(
        /duplicate|unique|23505/i,
      );
    });

    it('a record is either a lock (owner, no response) or completed (response, no owner)', async () => {
      const insert = (owner_: string, response: string) =>
        app.$executeRawUnsafe(
          `INSERT INTO idempotency_keys (key, owner, fingerprint, response, expires_at) VALUES (gen_random_uuid()::text, ${owner_}, 'fp', ${response}, now() + interval '1 minute')`,
        );
      await expect(insert('NULL', 'NULL')).rejects.toThrow(/check|23514/i);
      await expect(
        insert('gen_random_uuid()', `'{"status":201}'`),
      ).rejects.toThrow(/check|23514/i);
      await expect(insert('gen_random_uuid()', 'NULL')).resolves.toBeDefined();
      await expect(insert('NULL', `'{"status":201}'`)).resolves.toBeDefined();
    });

    it('is a global table with no tenant column: the scope is part of the key', async () => {
      const columns = await owner.$queryRawUnsafe<{ column_name: string }[]>(
        `SELECT column_name FROM information_schema.columns WHERE table_name = 'idempotency_keys'`,
      );
      expect(columns.map((column) => column.column_name)).not.toContain(
        'tenant_id',
      );
    });
  });

  describe('clinical permissions migration (plans/04 §5)', () => {
    const NEW_KEYS = PERMISSION_KEYS.filter(
      (key) =>
        ![
          'tenant.read',
          'tenant.settings.manage',
          'branches.read',
          'branches.manage',
          'members.invite',
          'members.read',
          'members.manage',
        ].includes(key),
    );

    const grantedKeys = async (tenantId: string, roleKey: string) => {
      const rows = await owner.$queryRawUnsafe<{ key: string }[]>(
        `SELECT p.key FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id AND r.tenant_id = rp.tenant_id
           JOIN permissions p ON p.id = rp.permission_id
          WHERE rp.tenant_id = $1::uuid AND r.key = $2
          ORDER BY p.key`,
        tenantId,
        roleKey,
      );
      return rows.map((row) => row.key);
    };

    /** Puts a clinic back into the state it had before this migration existed. */
    async function strip(tenantId: string) {
      await owner.$executeRawUnsafe(
        `DELETE FROM role_permissions rp USING permissions p
          WHERE rp.permission_id = p.id AND rp.tenant_id = $1::uuid
            AND p.key = ANY($2::text[])`,
        tenantId,
        NEW_KEYS,
      );
    }

    const applyMigration = async () => {
      for (const statement of statementsOf('_clinical_permissions')) {
        await owner.$executeRawUnsafe(statement);
      }
    };

    it('the permissions table equals the catalog: thirteen new keys, each with a description', async () => {
      expect(NEW_KEYS).toHaveLength(13);
      const rows = await owner.$queryRawUnsafe<
        { key: string; description: string }[]
      >(`SELECT key, description FROM permissions ORDER BY key`);
      expect(rows.map((row) => row.key)).toEqual([...PERMISSION_KEYS].sort());
      for (const row of rows) {
        expect(row.description).toBe(
          PERMISSION_DESCRIPTIONS[row.key as PermissionKey],
        );
      }
    });

    it('gives an existing clinic exactly the template grants on each system role', async () => {
      const clinic = await seedClinic(owner, 'existing', []);
      await strip(clinic.tenantId);
      expect(await grantedKeys(clinic.tenantId, 'doctor')).toEqual([
        'branches.read',
        'tenant.read',
      ]);

      await applyMigration();

      for (const template of ROLE_TEMPLATES) {
        expect(await grantedKeys(clinic.tenantId, template.key)).toEqual(
          [...template.permissions].sort(),
        );
      }
    });

    it('clinical roles get the medical-record keys; owner, admin and reception do not (D2)', async () => {
      const clinic = await seedClinic(owner, 'existing', []);
      await strip(clinic.tenantId);
      await applyMigration();

      for (const roleKey of ['owner', 'clinic_admin', 'receptionist']) {
        const keys = await grantedKeys(clinic.tenantId, roleKey);
        expect(
          keys.filter((key) => MEDICAL_RECORD_KEYS.includes(key as never)),
        ).toEqual([]);
      }
      expect(await grantedKeys(clinic.tenantId, 'doctor')).toEqual(
        expect.arrayContaining([...MEDICAL_RECORD_KEYS]),
      );
      expect(
        (await grantedKeys(clinic.tenantId, 'nurse')).filter((key) =>
          key.startsWith('encounters.'),
        ),
      ).toEqual(['encounters.intake', 'encounters.read']);
    });

    it('can be applied twice without duplicating grants', async () => {
      const clinic = await seedClinic(owner, 'existing', []);
      const before = await owner.rolePermission.count({
        where: { tenantId: clinic.tenantId },
      });
      await strip(clinic.tenantId);
      await applyMigration();
      await applyMigration();
      expect(
        await owner.rolePermission.count({
          where: { tenantId: clinic.tenantId },
        }),
      ).toBe(before);
    });

    it('only touches system roles: a custom role that reuses a system key gets nothing', async () => {
      const tenantId = await raw.tenant(owner, 'custom-roles');
      const custom = await owner.role.create({
        data: { tenantId, key: 'doctor', name: 'Our doctors', isSystem: false },
      });
      await applyMigration();
      expect(
        await owner.rolePermission.count({ where: { roleId: custom.id } }),
      ).toBe(0);
    });

    it('does not cross clinics: each clinic gets its own role rows', async () => {
      const first = await seedClinic(owner, 'first', []);
      const second = await seedClinic(owner, 'second', []);
      await strip(first.tenantId);
      await strip(second.tenantId);
      await applyMigration();
      const rows = await owner.$queryRawUnsafe<{ bad: number }[]>(
        `SELECT count(*)::int AS bad FROM role_permissions rp
           JOIN roles r ON r.id = rp.role_id
          WHERE r.tenant_id <> rp.tenant_id`,
      );
      expect(rows[0]!.bad).toBe(0);
    });

    it('a clinic with no roles is left alone', async () => {
      const tenantId = await raw.tenant(owner, 'empty-clinic');
      await applyMigration();
      expect(await owner.rolePermission.count({ where: { tenantId } })).toBe(0);
    });
  });

  describe('patients and tenant counters (sub-phase 5.1, plans/04 §4.1, §7.1, §7.2)', () => {
    interface TwoClinics {
      a: { tenantId: string; membershipId: string };
      b: { tenantId: string; membershipId: string };
    }
    async function twoClinics(): Promise<TwoClinics> {
      const clinicA = await seedClinic(owner, 'patients-a', [
        { email: 'pa@example.com', roles: ['owner'] },
      ]);
      const clinicB = await seedClinic(owner, 'patients-b', [
        { email: 'pb@example.com', roles: ['owner'] },
      ]);
      return {
        a: {
          tenantId: clinicA.tenantId,
          membershipId: clinicA.members['pa@example.com']!.membershipId,
        },
        b: {
          tenantId: clinicB.tenantId,
          membershipId: clinicB.members['pb@example.com']!.membershipId,
        },
      };
    }
    const insertPatient = (
      client: PrismaClient,
      values: {
        tenantId: string;
        membershipId: string;
        number?: string;
        firstName?: string;
        lastName?: string;
        phone?: string | null;
        archivedAt?: string | null;
        archiveReason?: string | null;
        createdBy?: string;
      },
    ) =>
      client.$executeRawUnsafe(
        `INSERT INTO patients (id, tenant_id, patient_number, first_name, last_name, phone,
           archived_at, archive_reason, created_by_membership_id, updated_by_membership_id)
         VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4, $5, $6::timestamptz, $7, $8::uuid, $9::uuid)`,
        values.tenantId,
        values.number ?? 'P-000001',
        values.firstName ?? 'Juan',
        values.lastName ?? 'Dela Cruz',
        values.phone ?? null,
        values.archivedAt ?? null,
        values.archiveReason ?? null,
        values.createdBy ?? values.membershipId,
        values.membershipId,
      );

    it('the patient number is unique within a clinic but may repeat across clinics', async () => {
      const { a, b } = await twoClinics();
      await insertPatient(owner, { ...a });
      await insertPatient(owner, { ...b }); // same number, other clinic: fine
      await expect(insertPatient(owner, { ...a })).rejects.toThrow(
        /duplicate|unique|23505/i,
      );
    });

    it('a patient cannot point at another clinic’s membership (composite foreign key)', async () => {
      const { a, b } = await twoClinics();
      await expect(
        insertPatient(owner, { ...a, createdBy: b.membershipId }),
      ).rejects.toThrow(/foreign key|23503/i);
    });

    it('names must not be blank, phones must be E.164, a patient is archived with a reason or not at all', async () => {
      const { a } = await twoClinics();
      await expect(
        insertPatient(owner, { ...a, firstName: '   ' }),
      ).rejects.toThrow(/check|23514/i);
      await expect(
        insertPatient(owner, { ...a, phone: '0917 123 4567' }),
      ).rejects.toThrow(/check|23514/i);
      await expect(
        insertPatient(owner, { ...a, number: 'X-1' }),
      ).rejects.toThrow(/check|23514/i);
      await expect(
        insertPatient(owner, { ...a, archivedAt: '2026-01-01T00:00:00Z' }),
      ).rejects.toThrow(/check|23514/i);
      await expect(
        insertPatient(owner, { ...a, archiveReason: 'no date' }),
      ).rejects.toThrow(/check|23514/i);
      await expect(
        insertPatient(owner, {
          ...a,
          archivedAt: '2026-01-01T00:00:00Z',
          archiveReason: 'moved',
        }),
      ).resolves.toBeDefined();
    });

    it('search_name is generated: lower case, no accents, one space between words', async () => {
      const { a } = await twoClinics();
      await insertPatient(owner, {
        ...a,
        firstName: '  José ',
        lastName: 'Peña   Reyes',
      });
      const [row] = await owner.$queryRawUnsafe<{ search_name: string }[]>(
        `SELECT search_name FROM patients WHERE tenant_id = $1::uuid`,
        a.tenantId,
      );
      expect(row!.search_name).toBe('jose pena reyes');
      // A generated column cannot be written.
      await expect(
        owner.$executeRawUnsafe(`UPDATE patients SET search_name = 'x'`),
      ).rejects.toThrow(/generated|42P10|428C9/i);
    });

    it('the search index is the composite tenant + trigram GiST index and the planner uses it', async () => {
      const [index] = await owner.$queryRawUnsafe<{ definition: string }[]>(
        `SELECT indexdef AS definition FROM pg_indexes
          WHERE tablename = 'patients' AND indexdef ILIKE '%gist%'`,
      );
      expect(index!.definition).toMatch(
        /tenant_id,\s*search_name\s+gist_trgm_ops/i,
      );
      const plan = await owner.$transaction(async (tx) => {
        await tx.$executeRawUnsafe(`SET LOCAL enable_seqscan = off`);
        return tx.$queryRawUnsafe<{ 'QUERY PLAN': string }[]>(
          `EXPLAIN SELECT id FROM patients
            WHERE tenant_id = gen_random_uuid() AND search_name % 'juan'`,
        );
      });
      expect(plan.map((line) => line['QUERY PLAN']).join('\n')).toMatch(
        /patients_tenant_id_search_name/i,
      );
    });

    it('the runtime role can register and edit patients but never delete them (archive only)', async () => {
      const { a } = await twoClinics();
      await insertPatient(app, { ...a });
      await expect(
        app.$executeRawUnsafe(`UPDATE patients SET city = 'Manila'`),
      ).resolves.toBe(1);
      await expect(
        app.$executeRawUnsafe(`DELETE FROM patients`),
      ).rejects.toThrow(/permission denied|42501/i);
    });

    it('a clinic has one counter per key, a counter never goes negative, and counters are per clinic', async () => {
      const { a, b } = await twoClinics();
      const insertCounter = (tenantId: string, value: number) =>
        owner.$executeRawUnsafe(
          `INSERT INTO tenant_counters (id, tenant_id, key, value) VALUES (gen_random_uuid(), $1::uuid, 'patient_number', $2)`,
          tenantId,
          value,
        );
      await insertCounter(a.tenantId, 0);
      await insertCounter(b.tenantId, 0);
      await expect(insertCounter(a.tenantId, 0)).rejects.toThrow(
        /duplicate|unique|23505/i,
      );
      await expect(
        owner.$executeRawUnsafe(`UPDATE tenant_counters SET value = -1`),
      ).rejects.toThrow(/check|23514/i);
    });
  });

  describe('practitioner profiles and schedules (sub-phase 5.2, plans/04 §4.1)', () => {
    async function twoProfiles() {
      const clinics = [];
      for (const slug of ['prac-a', 'prac-b']) {
        const clinic = await seedClinic(owner, slug, [
          { email: `${slug}@example.com`, roles: ['doctor'] },
        ]);
        const membershipId =
          clinic.members[`${slug}@example.com`]!.membershipId;
        const profile = await owner.practitionerProfile.create({
          data: { tenantId: clinic.tenantId, membershipId, displayName: slug },
        });
        clinics.push({ ...clinic, membershipId, profileId: profile.id });
      }
      return { a: clinics[0]!, b: clinics[1]! };
    }
    const insertBlock = (
      client: PrismaClient,
      block: {
        tenantId: string;
        profileId: string;
        branchId: string;
        weekday?: number;
        start?: number;
        end?: number;
      },
    ) =>
      client.$executeRawUnsafe(
        `INSERT INTO practitioner_schedules (id, tenant_id, practitioner_profile_id, branch_id, weekday, start_minute, end_minute)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4, $5, $6)`,
        block.tenantId,
        block.profileId,
        block.branchId,
        block.weekday ?? 1,
        block.start ?? 540,
        block.end ?? 720,
      );

    it('composite foreign keys refuse another clinic’s membership, profile or branch', async () => {
      const { a, b } = await twoProfiles();
      await expect(
        owner.$executeRawUnsafe(
          `INSERT INTO practitioner_profiles (id, tenant_id, membership_id, display_name) VALUES (gen_random_uuid(), $1::uuid, $2::uuid, 'x')`,
          a.tenantId,
          b.membershipId,
        ),
      ).rejects.toThrow(/foreign key|23503/i);
      await expect(
        insertBlock(owner, { ...a, profileId: b.profileId }),
      ).rejects.toThrow(/foreign key|23503/i);
      await expect(
        insertBlock(owner, { ...a, branchId: b.branchId }),
      ).rejects.toThrow(/foreign key|23503/i);
    });

    it('weekdays are 1-7, times 00:00-24:00 and a block ends after it starts', async () => {
      const { a } = await twoProfiles();
      for (const bad of [
        { weekday: 0 },
        { weekday: 8 },
        { start: -1 },
        { end: 1441 },
        { start: 600, end: 600 },
      ]) {
        await expect(insertBlock(owner, { ...a, ...bad })).rejects.toThrow(
          /check|23514|range/i,
        );
      }
    });

    it('the database refuses overlapping blocks but allows back-to-back ones and other days', async () => {
      const { a } = await twoProfiles();
      await insertBlock(app, a);
      await insertBlock(app, { ...a, start: 720, end: 900 });
      await insertBlock(app, { ...a, weekday: 2 });
      await expect(
        insertBlock(app, { ...a, start: 600, end: 660 }),
      ).rejects.toThrow(/exclusion|23P01/i);
    });

    it('the runtime role may delete schedule blocks but never a profile (deactivate instead)', async () => {
      const { a } = await twoProfiles();
      await insertBlock(app, a);
      await expect(
        app.$executeRawUnsafe(`DELETE FROM practitioner_schedules`),
      ).resolves.toBe(1);
      await expect(
        app.$executeRawUnsafe(`DELETE FROM practitioner_profiles`),
      ).rejects.toThrow(/permission denied|42501/i);
    });
  });

  describe('services (sub-phase 5.2, plans/04-services-catalog.md §4)', () => {
    const insertService = (
      client: PrismaClient,
      service: {
        tenantId: string;
        name?: string;
        minutes?: number;
        price?: string | null;
        currency?: string;
      },
    ) =>
      client.$executeRawUnsafe(
        `INSERT INTO services (id, tenant_id, name, default_duration_minutes, price, currency)
         VALUES (gen_random_uuid(), $1::uuid, $2, $3, $4::numeric, $5)`,
        service.tenantId,
        service.name ?? 'Consultation',
        service.minutes ?? 30,
        service.price ?? null,
        service.currency ?? 'PHP',
      );

    it('checks refuse a blank name, a duration outside 5-480, a negative price and another currency', async () => {
      const clinic = await seedClinic(owner, 'svc', []);
      for (const bad of [
        { name: '   ' },
        { minutes: 4 },
        { minutes: 481 },
        { price: '-0.01' },
        { currency: 'USD' },
      ]) {
        await expect(
          insertService(owner, { ...clinic, ...bad }),
        ).rejects.toThrow(/check|23514/i);
      }
    });

    it('a name is unique per clinic, ignoring case', async () => {
      const first = await seedClinic(owner, 'svc-a', []);
      const second = await seedClinic(owner, 'svc-b', []);
      await insertService(app, first);
      await insertService(app, second);
      await expect(
        insertService(app, { ...first, name: 'CONSULTATION' }),
      ).rejects.toThrow(/unique|23505/i);
    });

    it('the runtime role never deletes a service (deactivate instead)', async () => {
      const clinic = await seedClinic(owner, 'svc', []);
      await insertService(app, clinic);
      await expect(
        app.$executeRawUnsafe(`DELETE FROM services`),
      ).rejects.toThrow(/permission denied|42501/i);
    });

    it('the migration gives an existing clinic one default service, and never a second', async () => {
      const without = await seedClinic(owner, 'svc-without', []);
      const having = await seedClinic(owner, 'svc-having', []);
      await insertService(owner, { ...having, name: 'general Consultation' });
      const backfill = statementsOf('_services').filter((statement) =>
        statement.startsWith('INSERT INTO'),
      );
      expect(backfill).toHaveLength(1);
      await owner.$executeRawUnsafe(backfill[0]!);
      await owner.$executeRawUnsafe(backfill[0]!);

      const rows = await owner.service.findMany();
      expect(rows.filter((r) => r.tenantId === having.tenantId)).toHaveLength(
        1,
      );
      const added = rows.filter((r) => r.tenantId === without.tenantId);
      expect(added).toHaveLength(1);
      expect(added[0]).toMatchObject({
        ...DEFAULT_SERVICE,
        price: null,
        currency: 'PHP',
        isActive: true,
      });
    });
  });

  describe('appointments (sub-phase 5.3, plans/04-appointments.md §4)', () => {
    async function clinicWithAppointmentParts(slug: string) {
      const email = `${slug}@example.com`;
      const clinic = await seedClinic(owner, slug, [
        { email, roles: ['doctor'] },
      ]);
      const membershipId = clinic.members[email]!.membershipId;
      const patient = await owner.patient.create({
        data: {
          tenantId: clinic.tenantId,
          patientNumber: 'P-000001',
          firstName: 'A',
          lastName: 'B',
          createdByMembershipId: membershipId,
          updatedByMembershipId: membershipId,
        },
      });
      const service = await owner.service.create({
        data: {
          tenantId: clinic.tenantId,
          name: 'Consultation',
          defaultDurationMinutes: 30,
        },
      });
      return {
        tenantId: clinic.tenantId,
        branchId: clinic.branchId,
        membershipId,
        patientId: patient.id,
        serviceId: service.id,
      };
    }
    type Parts = Awaited<ReturnType<typeof clinicWithAppointmentParts>>;
    interface Row extends Parts {
      kind?: string;
      status?: string;
      from?: string;
      to?: string;
      reason?: string | null;
      checkedInAt?: string | null;
      cancelledAt?: string | null;
      cancelReason?: string | null;
      version?: number;
    }
    const insert = (client: PrismaClient, row: Row) =>
      client.$executeRawUnsafe(
        `INSERT INTO appointments (id, tenant_id, branch_id, patient_id, practitioner_membership_id, service_id,
           kind, status, starts_at, ends_at, reason, checked_in_at, cancelled_at, cancel_reason, version,
           created_by_membership_id, updated_by_membership_id)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
           $6::appointment_kind, $7::appointment_status, $8::timestamptz, $9::timestamptz, $10,
           $11::timestamptz, $12::timestamptz, $13, $14, $4::uuid, $4::uuid)`,
        row.tenantId,
        row.branchId,
        row.patientId,
        row.membershipId,
        row.serviceId,
        row.kind ?? 'scheduled',
        row.status ?? 'scheduled',
        row.from ?? '2026-12-07T09:00:00Z',
        row.to ?? '2026-12-07T09:30:00Z',
        row.reason ?? null,
        row.checkedInAt ?? null,
        row.cancelledAt ?? null,
        row.cancelReason ?? null,
        row.version ?? 1,
      );
    const NOON = '2026-12-07T12:00:00Z';

    it('composite foreign keys refuse another clinic’s branch, patient, practitioner or service', async () => {
      const a = await clinicWithAppointmentParts('appt-a');
      const b = await clinicWithAppointmentParts('appt-b');
      for (const foreign of [
        { branchId: b.branchId },
        { patientId: b.patientId },
        { membershipId: b.membershipId },
        { serviceId: b.serviceId },
      ]) {
        await expect(insert(owner, { ...a, ...foreign })).rejects.toThrow(
          /foreign key|23503/i,
        );
      }
    });

    it('checks refuse impossible rows', async () => {
      const parts = await clinicWithAppointmentParts('appt');
      for (const bad of [
        { to: '2026-12-07T09:00:00Z' },
        { to: '2026-12-07T17:01:00Z' },
        { reason: '   ' },
        { status: 'checked_in' },
        { status: 'cancelled' },
        { status: 'cancelled', cancelledAt: NOON },
        { status: 'cancelled', cancelReason: 'x' },
        { status: 'cancelled', cancelledAt: NOON, cancelReason: '  ' },
        { cancelledAt: NOON, cancelReason: 'x' },
        { kind: 'walk_in' },
        { version: 0 },
      ]) {
        await expect(
          insert(owner, { ...parts, ...bad }),
          JSON.stringify(bad),
        ).rejects.toThrow(/check|23514/i);
      }
      await insert(owner, { ...parts, to: '2026-12-07T17:00:00Z' });
    });

    it('the database refuses overlapping slots but allows back-to-back, walk-ins and freed slots', async () => {
      const parts = await clinicWithAppointmentParts('appt');
      await insert(app, parts);
      await insert(app, {
        ...parts,
        from: '2026-12-07T09:30:00Z',
        to: '2026-12-07T10:00:00Z',
      });
      await insert(app, {
        ...parts,
        kind: 'walk_in',
        status: 'checked_in',
        checkedInAt: NOON,
      });
      await insert(app, {
        ...parts,
        status: 'cancelled',
        cancelledAt: NOON,
        cancelReason: 'x',
      });
      await insert(app, { ...parts, status: 'no_show' });
      await insert(app, { ...parts, status: 'completed' });
      await expect(
        insert(app, { ...parts, status: 'checked_in', checkedInAt: NOON }),
      ).rejects.toThrow(/exclusion|23P01/i);
    });

    it('the runtime role never deletes an appointment (cancel instead)', async () => {
      const parts = await clinicWithAppointmentParts('appt');
      await insert(app, parts);
      await expect(
        app.$executeRawUnsafe(`DELETE FROM appointments`),
      ).rejects.toThrow(/permission denied|42501/i);
    });
  });
  describe('encounters (sub-phase 5.4, plans/04-encounters.md §4)', () => {
    async function clinicWithEncounterParts(slug: string) {
      const email = `${slug}@example.com`;
      const clinic = await seedClinic(owner, slug, [
        { email, roles: ['doctor'] },
      ]);
      const membershipId = clinic.members[email]!.membershipId;
      const patient = await owner.patient.create({
        data: {
          tenantId: clinic.tenantId,
          patientNumber: 'P-000001',
          firstName: 'A',
          lastName: 'B',
          createdByMembershipId: membershipId,
          updatedByMembershipId: membershipId,
        },
      });
      const appointment = await owner.appointment.create({
        data: {
          tenantId: clinic.tenantId,
          branchId: clinic.branchId,
          patientId: patient.id,
          practitionerMembershipId: membershipId,
          kind: 'walk_in',
          status: 'checked_in',
          checkedInAt: new Date('2026-12-07T01:00:00Z'),
          startsAt: new Date('2026-12-07T01:00:00Z'),
          endsAt: new Date('2026-12-07T01:30:00Z'),
          createdByMembershipId: membershipId,
          updatedByMembershipId: membershipId,
        },
      });
      return {
        tenantId: clinic.tenantId,
        branchId: clinic.branchId,
        membershipId,
        patientId: patient.id,
        appointmentId: appointment.id,
      };
    }
    type Parts = Awaited<ReturnType<typeof clinicWithEncounterParts>>;
    interface EncounterRow extends Parts {
      status?: string;
      chiefComplaint?: string | null;
      subjective?: string | null;
      finalizedAt?: string | null;
      finalizedBy?: string | null;
      voidedAt?: string | null;
      voidReason?: string | null;
      version?: number;
      withAppointment?: boolean;
    }
    const NOON = '2026-12-07T04:00:00Z';
    const insertEncounter = async (
      client: PrismaClient,
      row: EncounterRow,
    ): Promise<string> => {
      const inserted = await client.$queryRawUnsafe<{ id: string }[]>(
        `INSERT INTO encounters (id, tenant_id, patient_id, branch_id, practitioner_membership_id, appointment_id,
           status, chief_complaint, subjective, started_at, finalized_at, finalized_by_membership_id,
           voided_at, void_reason, version, created_by_membership_id, updated_by_membership_id, updated_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::uuid,
           $6::encounter_status, $7, $8, '2026-12-07T01:00:00Z', $9::timestamptz, $10::uuid,
           $11::timestamptz, $12, $13, $4::uuid, $4::uuid, now())
         RETURNING id`,
        row.tenantId,
        row.patientId,
        row.branchId,
        row.membershipId,
        row.withAppointment === false ? null : row.appointmentId,
        row.status ?? 'draft',
        row.chiefComplaint ?? null,
        row.subjective ?? null,
        row.finalizedAt ?? null,
        row.finalizedBy ?? null,
        row.voidedAt ?? null,
        row.voidReason ?? null,
        row.version ?? 1,
      );
      return inserted[0]!.id;
    };
    const signedRow = (parts: Parts): EncounterRow => ({
      ...parts,
      status: 'finalized',
      finalizedAt: NOON,
      finalizedBy: parts.membershipId,
    });
    const insertVitalSigns = (
      client: PrismaClient,
      parts: Parts,
      encounterId: string,
      columns: Record<string, number | null> = { heart_rate_bpm: 70 },
    ) => {
      const names = Object.keys(columns);
      return client.$executeRawUnsafe(
        `INSERT INTO vital_signs (id, tenant_id, encounter_id, measured_at, recorded_by_membership_id, updated_at${names.map((name) => `, ${name}`).join('')})
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, '2026-12-07T01:00:00Z', $3::uuid, now()${names.map((_, index) => `, $${index + 4}`).join('')})`,
        parts.tenantId,
        encounterId,
        parts.membershipId,
        ...Object.values(columns),
      );
    };
    const insertDiagnosis = (
      client: PrismaClient,
      parts: Parts,
      encounterId: string,
      {
        description = 'Flu',
        icd10Code = null,
        isPrimary = false,
      }: {
        description?: string;
        icd10Code?: string | null;
        isPrimary?: boolean;
      } = {},
    ) =>
      client.$executeRawUnsafe(
        `INSERT INTO diagnoses (id, tenant_id, encounter_id, description, icd10_code, is_primary,
           created_by_membership_id, updated_by_membership_id, updated_at)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6::uuid, $6::uuid, now())`,
        parts.tenantId,
        encounterId,
        description,
        icd10Code,
        isPrimary,
        parts.membershipId,
      );
    const insertAmendment = (
      client: PrismaClient,
      parts: Parts,
      encounterId: string,
      {
        text = 'Correction',
        reason = 'Review',
      }: { text?: string; reason?: string } = {},
    ) =>
      client.$executeRawUnsafe(
        `INSERT INTO encounter_amendments (id, tenant_id, encounter_id, text, reason, author_membership_id)
         VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5::uuid)`,
        parts.tenantId,
        encounterId,
        text,
        reason,
        parts.membershipId,
      );
    const FINALIZED_REFUSAL = /not a draft|P0001/i;

    it('composite foreign keys refuse another clinic’s patient, branch, member, appointment and encounter', async () => {
      const a = await clinicWithEncounterParts('enc-a');
      const b = await clinicWithEncounterParts('enc-b');
      for (const foreign of [
        { patientId: b.patientId },
        { branchId: b.branchId },
        { membershipId: b.membershipId },
        { appointmentId: b.appointmentId },
      ]) {
        await expect(
          insertEncounter(owner, { ...a, ...foreign }),
          JSON.stringify(foreign),
        ).rejects.toThrow(/foreign key|23503/i);
      }
      const foreignEncounterId = await insertEncounter(owner, b);
      await expect(
        insertVitalSigns(owner, a, foreignEncounterId),
      ).rejects.toThrow(/foreign key|23503/i);
      await expect(
        insertDiagnosis(owner, a, foreignEncounterId),
      ).rejects.toThrow(/foreign key|23503/i);
    });

    it('checks refuse impossible encounters', async () => {
      const parts = await clinicWithEncounterParts('enc');
      for (const bad of [
        { status: 'finalized' },
        { status: 'finalized', finalizedAt: NOON },
        { finalizedAt: NOON, finalizedBy: parts.membershipId },
        { status: 'voided', voidedAt: NOON },
        { status: 'voided', voidedAt: NOON, voidReason: '  ' },
        { voidedAt: NOON, voidReason: 'x' },
        { chiefComplaint: '  ' },
        { subjective: 'x'.repeat(20_001) },
        { version: 0 },
      ]) {
        await expect(
          insertEncounter(owner, { ...parts, withAppointment: false, ...bad }),
          JSON.stringify(bad).slice(0, 80),
        ).rejects.toThrow(/check|23514/i);
      }
      await insertEncounter(owner, {
        ...signedRow(parts),
        withAppointment: false,
      });
      await insertEncounter(owner, {
        ...parts,
        withAppointment: false,
        status: 'voided',
        voidedAt: NOON,
        voidReason: 'Mistake',
      });
    });

    it('checks refuse impossible vital signs, diagnoses and amendments', async () => {
      const parts = await clinicWithEncounterParts('enc');
      const encounterId = await insertEncounter(owner, parts);
      for (const bad of [
        { heart_rate_bpm: null },
        { temperature_c: 45.1 },
        { oxygen_saturation_pct: 101 },
        { weight_kg: 0.2 },
        { systolic_mmhg: 120 },
        { systolic_mmhg: 80, diastolic_mmhg: 80 },
      ] as Record<string, number | null>[]) {
        await expect(
          insertVitalSigns(owner, parts, encounterId, bad),
          JSON.stringify(bad),
        ).rejects.toThrow(/check|23514/i);
      }
      await insertVitalSigns(owner, parts, encounterId, {
        systolic_mmhg: 300,
        diastolic_mmhg: 200,
        temperature_c: 45,
      });
      for (const bad of [
        { description: ' ' },
        { icd10Code: 'j06.9' },
        { icd10Code: 'XYZ' },
      ]) {
        await expect(
          insertDiagnosis(owner, parts, encounterId, bad),
          JSON.stringify(bad),
        ).rejects.toThrow(/check|23514/i);
      }
      await insertDiagnosis(owner, parts, encounterId, { icd10Code: 'J06.9' });
      // ICD-10-CM codes may have a letter in the second or third place (5.5 ICD-10 lookup).
      await insertDiagnosis(owner, parts, encounterId, { icd10Code: 'C4A.0' });
      await insertDiagnosis(owner, parts, encounterId, { icd10Code: 'QA0.0' });
      const signedId = await insertEncounter(owner, {
        ...signedRow(parts),
        withAppointment: false,
      });
      for (const bad of [{ text: ' ' }, { reason: '' }]) {
        await expect(
          insertAmendment(owner, parts, signedId, bad),
        ).rejects.toThrow(/check|23514/i);
      }
    });

    it('allows one primary diagnosis per encounter', async () => {
      const parts = await clinicWithEncounterParts('enc');
      const encounterId = await insertEncounter(owner, parts);
      await insertDiagnosis(app, parts, encounterId, { isPrimary: true });
      await insertDiagnosis(app, parts, encounterId, { description: 'Other' });
      await expect(
        insertDiagnosis(app, parts, encounterId, {
          description: 'Third',
          isPrimary: true,
        }),
      ).rejects.toThrow(/unique|23505/i);
    });

    it('allows a second consultation for an appointment only once the first is voided', async () => {
      const parts = await clinicWithEncounterParts('enc');
      const first = await insertEncounter(app, parts);
      await expect(insertEncounter(app, parts)).rejects.toThrow(
        /unique|23505/i,
      );
      await app.$executeRawUnsafe(
        `UPDATE encounters SET status = 'voided', voided_at = now(), void_reason = 'x' WHERE id = $1::uuid`,
        first,
      );
      await insertEncounter(app, parts);
    });

    it('the runtime role edits a draft and its children', async () => {
      const parts = await clinicWithEncounterParts('enc');
      const encounterId = await insertEncounter(app, parts);
      await app.$executeRawUnsafe(
        `UPDATE encounters SET subjective = 'x', version = version + 1 WHERE id = $1::uuid`,
        encounterId,
      );
      await insertVitalSigns(app, parts, encounterId);
      await insertDiagnosis(app, parts, encounterId);
      await app.$executeRawUnsafe(`UPDATE diagnoses SET description = 'y'`);
      await app.$executeRawUnsafe(`DELETE FROM vital_signs`);
      await app.$executeRawUnsafe(`DELETE FROM diagnoses`);
    });

    it.each(['finalized', 'voided'])(
      'the database refuses any change to a %s encounter and its children, even as raw SQL',
      async (status) => {
        const parts = await clinicWithEncounterParts('enc');
        const encounterId = await insertEncounter(owner, parts);
        await insertVitalSigns(owner, parts, encounterId);
        await insertDiagnosis(owner, parts, encounterId);
        await app.$executeRawUnsafe(
          status === 'finalized'
            ? `UPDATE encounters SET status = 'finalized', finalized_at = now(), finalized_by_membership_id = practitioner_membership_id WHERE id = $1::uuid`
            : `UPDATE encounters SET status = 'voided', voided_at = now(), void_reason = 'x' WHERE id = $1::uuid`,
          encounterId,
        );
        for (const statement of [
          `UPDATE encounters SET subjective = 'changed'`,
          `UPDATE encounters SET status = 'draft', finalized_at = NULL, finalized_by_membership_id = NULL, voided_at = NULL, void_reason = NULL`,
          `UPDATE vital_signs SET heart_rate_bpm = 99`,
          `DELETE FROM vital_signs`,
          `UPDATE diagnoses SET description = 'changed'`,
          `DELETE FROM diagnoses`,
        ]) {
          await expect(
            app.$executeRawUnsafe(statement),
            statement,
          ).rejects.toThrow(FINALIZED_REFUSAL);
        }
        await expect(insertVitalSigns(app, parts, encounterId)).rejects.toThrow(
          FINALIZED_REFUSAL,
        );
        await expect(insertDiagnosis(app, parts, encounterId)).rejects.toThrow(
          FINALIZED_REFUSAL,
        );
        const stored = await owner.encounter.findUniqueOrThrow({
          where: { id: encounterId },
          include: { vitalSigns: true, diagnoses: true },
        });
        expect(stored).toMatchObject({ status, subjective: null });
        expect(stored.vitalSigns).toHaveLength(1);
        expect(stored.diagnoses).toHaveLength(1);
      },
    );

    it('amendments only on a signed encounter, and never changed or removed', async () => {
      const parts = await clinicWithEncounterParts('enc');
      const draftId = await insertEncounter(app, parts);
      await expect(insertAmendment(app, parts, draftId)).rejects.toThrow(
        /not finalized|P0001/i,
      );
      const signedId = await insertEncounter(app, {
        ...signedRow(parts),
        withAppointment: false,
      });
      await insertAmendment(app, parts, signedId);
      for (const statement of [
        `UPDATE encounter_amendments SET text = 'changed'`,
        `DELETE FROM encounter_amendments`,
      ]) {
        await expect(
          app.$executeRawUnsafe(statement),
          statement,
        ).rejects.toThrow(/permission denied|42501/i);
      }
    });

    it('the runtime role never deletes an encounter (void instead)', async () => {
      const parts = await clinicWithEncounterParts('enc');
      await insertEncounter(app, parts);
      await expect(
        app.$executeRawUnsafe(`DELETE FROM encounters`),
      ).rejects.toThrow(/permission denied|42501/i);
    });

    describe('prescriptions (sub-phase 5.5a, plans/04-prescriptions.md §4)', () => {
      const insertPrescription = async (
        client: PrismaClient,
        parts: Parts,
        encounterId: string,
        columns: Record<string, string | number | null> = {},
      ): Promise<string> => {
        const names = Object.keys(columns);
        const inserted = await client.$queryRawUnsafe<{ id: string }[]>(
          `INSERT INTO prescriptions (id, tenant_id, encounter_id, created_by_membership_id, updated_by_membership_id, updated_at${names.map((name) => `, ${name}`).join('')})
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $3::uuid, now()${names.map((name, index) => `, $${index + 4}${name.endsWith('_at') ? '::timestamptz' : ''}`).join('')})
           RETURNING id`,
          parts.tenantId,
          encounterId,
          parts.membershipId,
          ...Object.values(columns),
        );
        return inserted[0]!.id;
      };
      const insertItem = (
        client: PrismaClient,
        parts: Parts,
        prescriptionId: string,
        {
          position = 1,
          genericName = 'Paracetamol',
          instructions = 'One tablet as needed',
        }: {
          position?: number;
          genericName?: string;
          instructions?: string;
        } = {},
      ) =>
        client.$executeRawUnsafe(
          `INSERT INTO prescription_items (id, tenant_id, prescription_id, position, generic_name, instructions, updated_at)
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, now())`,
          parts.tenantId,
          prescriptionId,
          position,
          genericName,
          instructions,
        );
      const ISSUED = {
        prescription_number: 'RX-000001',
        issued_at: NOON,
        prescriber_name: 'Dr. A',
        prescriber_prc_license_number: '0123456',
        clinic_name: 'Clinic',
        branch_name: 'Main',
        patient_full_name: 'A B',
      };

      it('composite foreign keys refuse another clinic’s encounter and prescription', async () => {
        const a = await clinicWithEncounterParts('rx-a');
        const b = await clinicWithEncounterParts('rx-b');
        const foreignEncounterId = await insertEncounter(owner, b);
        await expect(
          insertPrescription(owner, a, foreignEncounterId),
        ).rejects.toThrow(/foreign key|23503/i);
        const foreignPrescriptionId = await insertPrescription(
          owner,
          b,
          foreignEncounterId,
        );
        await expect(
          insertItem(owner, a, foreignPrescriptionId),
        ).rejects.toThrow(/foreign key|23503/i);
      });

      it('checks refuse impossible prescriptions and items', async () => {
        const parts = await clinicWithEncounterParts('rx');
        for (const bad of [
          { notes: '  ' },
          { notes: 'x'.repeat(1_001) },
          { prescription_number: 'RX-000001' },
        ] as Record<string, string | null>[]) {
          const encounterId = await insertEncounter(owner, {
            ...parts,
            withAppointment: false,
          });
          await expect(
            insertPrescription(owner, parts, encounterId, bad),
            JSON.stringify(bad).slice(0, 80),
          ).rejects.toThrow(/check|23514/i);
        }
        for (const bad of [
          { ...ISSUED, prescriber_prc_license_number: null },
          { ...ISSUED, issued_at: null },
          { ...ISSUED, patient_full_name: null },
        ]) {
          const encounterId = await insertEncounter(owner, {
            ...parts,
            withAppointment: false,
          });
          await expect(
            insertPrescription(owner, parts, encounterId, bad),
            JSON.stringify(bad).slice(0, 80),
          ).rejects.toThrow(/check|23514/i);
        }
        const encounterId = await insertEncounter(owner, parts);
        const prescriptionId = await insertPrescription(
          owner,
          parts,
          encounterId,
          ISSUED,
        );
        for (const bad of [
          { position: 0 },
          { position: 31 },
          { genericName: ' ' },
          { instructions: '' },
        ]) {
          await expect(
            insertItem(owner, parts, prescriptionId, bad),
            JSON.stringify(bad),
          ).rejects.toThrow(/check|23514/i);
        }
        await insertItem(owner, parts, prescriptionId, { position: 30 });
      });

      it('one prescription per encounter, one item per position, one number per clinic', async () => {
        const parts = await clinicWithEncounterParts('rx');
        const first = await insertEncounter(app, parts);
        const prescriptionId = await insertPrescription(
          app,
          parts,
          first,
          ISSUED,
        );
        await expect(insertPrescription(app, parts, first)).rejects.toThrow(
          /unique|23505/i,
        );
        await insertItem(app, parts, prescriptionId);
        await expect(insertItem(app, parts, prescriptionId)).rejects.toThrow(
          /unique|23505/i,
        );
        const second = await insertEncounter(app, {
          ...parts,
          withAppointment: false,
        });
        await expect(
          insertPrescription(app, parts, second, ISSUED),
        ).rejects.toThrow(/unique|23505/i);
        const other = await clinicWithEncounterParts('rx-other');
        await insertPrescription(
          app,
          other,
          await insertEncounter(app, other),
          ISSUED,
        );
      });

      describe('prescription templates and the branch phone (5.5b)', () => {
        const insertTemplate = async (
          client: PrismaClient,
          parts: Parts,
          profileId: string,
          {
            headerLines = '{}',
            footerNote = null,
            paperSize = 'half_letter',
            version = 1,
          }: {
            headerLines?: string;
            footerNote?: string | null;
            paperSize?: string;
            version?: number;
          } = {},
        ) =>
          client.$executeRawUnsafe(
            `INSERT INTO prescription_templates (id, tenant_id, practitioner_profile_id, header_lines, footer_note,
               paper_size, version, created_by_membership_id, updated_by_membership_id, updated_at)
             VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::text[], $4, $5::prescription_paper_size, $6,
               $7::uuid, $7::uuid, now())`,
            parts.tenantId,
            profileId,
            headerLines,
            footerNote,
            paperSize,
            version,
            parts.membershipId,
          );
        const profileFor = async (parts: Parts) =>
          (
            await owner.practitionerProfile.create({
              data: {
                tenantId: parts.tenantId,
                membershipId: parts.membershipId,
                displayName: 'Dr. A',
              },
            })
          ).id;

        it('one template per profile, never another clinic’s, with checks', async () => {
          const a = await clinicWithEncounterParts('tpl-a');
          const b = await clinicWithEncounterParts('tpl-b');
          const profileA = await profileFor(a);
          const profileB = await profileFor(b);
          await expect(insertTemplate(owner, a, profileB)).rejects.toThrow(
            /foreign key|23503/i,
          );
          for (const bad of [
            { headerLines: '{a,b,c,d}' },
            { footerNote: '  ' },
            { footerNote: 'x'.repeat(301) },
            { version: 0 },
          ]) {
            await expect(
              insertTemplate(owner, a, profileA, bad),
              JSON.stringify(bad).slice(0, 80),
            ).rejects.toThrow(/check|23514/i);
          }
          await expect(
            insertTemplate(owner, a, profileA, { paperSize: 'b5' }),
          ).rejects.toThrow(/invalid input value|22P02/i);
          await insertTemplate(app, a, profileA, { headerLines: '{a,b,c}' });
          await expect(insertTemplate(app, a, profileA)).rejects.toThrow(
            /unique|23505/i,
          );
          await app.$executeRawUnsafe(
            `UPDATE prescription_templates SET footer_note = 'x', version = version + 1`,
          );
          await expect(
            app.$executeRawUnsafe(`DELETE FROM prescription_templates`),
          ).rejects.toThrow(/permission denied|42501/i);
        });

        it('a branch phone is in E.164', async () => {
          const parts = await clinicWithEncounterParts('phone');
          await expect(
            owner.$executeRawUnsafe(
              `UPDATE branches SET contact_phone = '0281234567' WHERE id = $1::uuid`,
              parts.branchId,
            ),
          ).rejects.toThrow(/check|23514/i);
          await app.$executeRawUnsafe(
            `UPDATE branches SET contact_phone = '+63281234567' WHERE id = $1::uuid`,
            parts.branchId,
          );
        });

        it('a prescription issued before templates existed has no template lines', async () => {
          const parts = await clinicWithEncounterParts('rx-old');
          const encounterId = await insertEncounter(owner, parts);
          await insertPrescription(owner, parts, encounterId, ISSUED);
          expect(
            await owner.prescription.findFirstOrThrow({
              where: { encounterId },
            }),
          ).toMatchObject({
            prescriberHeaderLines: [],
            clinicHoursLines: [],
            prescriberFooterNote: null,
            paperSize: null,
          });
        });
      });

      describe('practitioner signatures (5.5c)', () => {
        const PNG_BYTES = Buffer.from('89504e470d0a1a0a', 'hex');
        const insertSignature = async (
          client: PrismaClient,
          parts: Parts,
          profileId: string,
          {
            contentType = 'image/png',
            byteSize = 8,
            widthPx = 400,
            heightPx = 120,
            retiredAt = null,
            retiredBy = null,
          }: {
            contentType?: string;
            byteSize?: number;
            widthPx?: number;
            heightPx?: number;
            retiredAt?: string | null;
            retiredBy?: string | null;
          } = {},
        ): Promise<string> => {
          const inserted = await client.$queryRawUnsafe<{ id: string }[]>(
            `INSERT INTO practitioner_signatures (id, tenant_id, practitioner_profile_id, image, content_type,
               byte_size, width_px, height_px, sha256, uploaded_by_membership_id, retired_at, retired_by_membership_id)
             VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3, $4, $5, $6, $7, 'abc', $8::uuid,
               $9::timestamptz, $10::uuid)
             RETURNING id`,
            parts.tenantId,
            profileId,
            PNG_BYTES,
            contentType,
            byteSize,
            widthPx,
            heightPx,
            parts.membershipId,
            retiredAt,
            retiredBy,
          );
          return inserted[0]!.id;
        };
        const profileFor = async (parts: Parts) =>
          (
            await owner.practitionerProfile.create({
              data: {
                tenantId: parts.tenantId,
                membershipId: parts.membershipId,
                displayName: 'Dr. A',
              },
            })
          ).id;

        it('checks, one active signature per profile, and never another clinic’s', async () => {
          const a = await clinicWithEncounterParts('sig-a');
          const b = await clinicWithEncounterParts('sig-b');
          const profileA = await profileFor(a);
          const profileB = await profileFor(b);
          await expect(insertSignature(owner, a, profileB)).rejects.toThrow(
            /foreign key|23503/i,
          );
          for (const bad of [
            { contentType: 'image/svg+xml' },
            { byteSize: 0 },
            { byteSize: 204_801 },
            { widthPx: 99 },
            { widthPx: 2_001 },
            { heightPx: 29 },
            { heightPx: 1_001 },
            { retiredAt: NOON },
            { retiredBy: a.membershipId },
          ]) {
            await expect(
              insertSignature(owner, a, profileA, bad),
              JSON.stringify(bad),
            ).rejects.toThrow(/check|23514/i);
          }
          await insertSignature(app, a, profileA);
          await expect(insertSignature(app, a, profileA)).rejects.toThrow(
            /unique|23505/i,
          );
          await insertSignature(app, a, profileA, {
            retiredAt: NOON,
            retiredBy: a.membershipId,
          });
        });

        it('the runtime role can only retire a signature, never change or delete one', async () => {
          const parts = await clinicWithEncounterParts('sig');
          const profileId = await profileFor(parts);
          await insertSignature(app, parts, profileId);
          for (const statement of [
            `UPDATE practitioner_signatures SET image = '\\x00'`,
            `UPDATE practitioner_signatures SET width_px = 500`,
            `DELETE FROM practitioner_signatures`,
          ]) {
            await expect(
              app.$executeRawUnsafe(statement),
              statement,
            ).rejects.toThrow(/permission denied|42501/i);
          }
          await app.$executeRawUnsafe(
            `UPDATE practitioner_signatures SET retired_at = now(), retired_by_membership_id = $1::uuid`,
            parts.membershipId,
          );
        });

        it('a prescription points at a signature of its own clinic, and only once issued', async () => {
          const a = await clinicWithEncounterParts('sig-rx-a');
          const b = await clinicWithEncounterParts('sig-rx-b');
          const signatureA = await insertSignature(
            owner,
            a,
            await profileFor(a),
          );
          const signatureB = await insertSignature(
            owner,
            b,
            await profileFor(b),
          );
          await expect(
            insertPrescription(owner, a, await insertEncounter(owner, a), {
              ...ISSUED,
              signature_id: signatureB,
            }),
          ).rejects.toThrow(/foreign key|23503/i);
          await expect(
            insertPrescription(
              owner,
              a,
              await insertEncounter(owner, { ...a, withAppointment: false }),
              { signature_id: signatureA },
            ),
          ).rejects.toThrow(/check|23514/i);
          await insertPrescription(
            owner,
            a,
            await insertEncounter(owner, {
              ...a,
              withAppointment: false,
            }),
            { ...ISSUED, signature_id: signatureA },
          );
        });
      });

      describe('prescription share links (5.5d-3)', () => {
        const DAY_LATER = '2026-12-08T04:00:00Z';
        const insertShareLink = async (
          client: PrismaClient,
          parts: Parts,
          prescriptionId: string,
          {
            createdAt = NOON,
            expiresAt = DAY_LATER,
            revokedAt = null,
            revokedBy = null,
          }: {
            createdAt?: string;
            expiresAt?: string;
            revokedAt?: string | null;
            revokedBy?: string | null;
          } = {},
        ): Promise<string> => {
          const inserted = await client.$queryRawUnsafe<{ id: string }[]>(
            `INSERT INTO prescription_share_links (id, tenant_id, prescription_id, created_by_membership_id,
               created_at, expires_at, revoked_at, revoked_by_membership_id)
             VALUES (gen_random_uuid(), $1::uuid, $2::uuid, $3::uuid, $4::timestamptz, $5::timestamptz,
               $6::timestamptz, $7::uuid)
             RETURNING id`,
            parts.tenantId,
            prescriptionId,
            parts.membershipId,
            createdAt,
            expiresAt,
            revokedAt,
            revokedBy,
          );
          return inserted[0]!.id;
        };
        const issuedPrescriptionFor = async (parts: Parts) =>
          insertPrescription(
            owner,
            parts,
            await insertEncounter(owner, { ...parts, withAppointment: false }),
            ISSUED,
          );

        it('is in the tenant registry', async () => {
          const { TENANT_OWNED_MODELS } =
            await import('../src/prisma/tenant-owned-models.js');
          expect(TENANT_OWNED_MODELS).toContain('PrescriptionShareLink');
        });

        it('checks, one active link per prescription, and never another clinic’s', async () => {
          const a = await clinicWithEncounterParts('link-a');
          const b = await clinicWithEncounterParts('link-b');
          const prescriptionA = await issuedPrescriptionFor(a);
          const prescriptionB = await issuedPrescriptionFor(b);
          await expect(
            insertShareLink(owner, a, prescriptionB),
          ).rejects.toThrow(/foreign key|23503/i);
          for (const bad of [
            { expiresAt: NOON },
            { revokedAt: DAY_LATER },
            { revokedBy: a.membershipId },
          ]) {
            await expect(
              insertShareLink(owner, a, prescriptionA, bad),
              JSON.stringify(bad),
            ).rejects.toThrow(/check|23514/i);
          }
          await insertShareLink(app, a, prescriptionA);
          await expect(insertShareLink(app, a, prescriptionA)).rejects.toThrow(
            /unique|23505/i,
          );
          await insertShareLink(app, a, prescriptionA, {
            revokedAt: DAY_LATER,
            revokedBy: a.membershipId,
          });
        });

        it('the runtime role can only revoke a link, never change or delete one', async () => {
          const parts = await clinicWithEncounterParts('link');
          await insertShareLink(app, parts, await issuedPrescriptionFor(parts));
          for (const statement of [
            `UPDATE prescription_share_links SET expires_at = expires_at + interval '1 year'`,
            `UPDATE prescription_share_links SET prescription_id = prescription_id`,
            `DELETE FROM prescription_share_links`,
          ]) {
            await expect(
              app.$executeRawUnsafe(statement),
              statement,
            ).rejects.toThrow(/permission denied|42501/i);
          }
          await app.$executeRawUnsafe(
            `UPDATE prescription_share_links SET revoked_at = now(), revoked_by_membership_id = $1::uuid`,
            parts.membershipId,
          );
        });
      });

      it('the runtime role edits and removes a draft’s prescription', async () => {
        const parts = await clinicWithEncounterParts('rx');
        const encounterId = await insertEncounter(app, parts);
        const prescriptionId = await insertPrescription(
          app,
          parts,
          encounterId,
        );
        await insertItem(app, parts, prescriptionId);
        await app.$executeRawUnsafe(`UPDATE prescriptions SET notes = 'x'`);
        await app.$executeRawUnsafe(
          `UPDATE prescription_items SET instructions = 'y'`,
        );
        await app.$executeRawUnsafe(`DELETE FROM prescription_items`);
        await app.$executeRawUnsafe(`DELETE FROM prescriptions`);
      });

      it.each(['finalized', 'voided'])(
        'the database refuses any change to the prescription of a %s encounter, even as raw SQL',
        async (status) => {
          const parts = await clinicWithEncounterParts('rx');
          const encounterId = await insertEncounter(owner, parts);
          const prescriptionId = await insertPrescription(
            owner,
            parts,
            encounterId,
          );
          await insertItem(owner, parts, prescriptionId);
          await app.$executeRawUnsafe(
            status === 'finalized'
              ? `UPDATE encounters SET status = 'finalized', finalized_at = now(), finalized_by_membership_id = practitioner_membership_id WHERE id = $1::uuid`
              : `UPDATE encounters SET status = 'voided', voided_at = now(), void_reason = 'x' WHERE id = $1::uuid`,
            encounterId,
          );
          for (const statement of [
            `UPDATE prescriptions SET notes = 'changed'`,
            `DELETE FROM prescriptions`,
            `UPDATE prescription_items SET instructions = 'changed'`,
            `DELETE FROM prescription_items`,
          ]) {
            await expect(
              app.$executeRawUnsafe(statement),
              statement,
            ).rejects.toThrow(FINALIZED_REFUSAL);
          }
          await expect(
            insertItem(app, parts, prescriptionId, { position: 2 }),
          ).rejects.toThrow(FINALIZED_REFUSAL);
          const otherEncounterId = await insertEncounter(owner, {
            ...parts,
            withAppointment: false,
          });
          await app.$executeRawUnsafe(
            `UPDATE encounters SET status = 'voided', voided_at = now(), void_reason = 'x' WHERE id = $1::uuid`,
            otherEncounterId,
          );
          await expect(
            insertPrescription(app, parts, otherEncounterId),
          ).rejects.toThrow(FINALIZED_REFUSAL);
          const stored = await owner.prescription.findFirstOrThrow({
            where: { encounterId },
            include: { items: true },
          });
          expect(stored.notes).toBeNull();
          expect(stored.items).toHaveLength(1);
        },
      );
    });
  });

  describe('clinical summary (sub-phase 5.4a, plans/04-clinical-history.md §4)', () => {
    async function clinicWithPatient(slug: string) {
      const email = `${slug}@example.com`;
      const clinic = await seedClinic(owner, slug, [
        { email, roles: ['doctor'] },
      ]);
      const membershipId = clinic.members[email]!.membershipId;
      const patient = await owner.patient.create({
        data: {
          tenantId: clinic.tenantId,
          patientNumber: 'P-000001',
          firstName: 'A',
          lastName: 'B',
          createdByMembershipId: membershipId,
          updatedByMembershipId: membershipId,
        },
      });
      return { tenantId: clinic.tenantId, membershipId, patientId: patient.id };
    }
    type Parts = Awaited<ReturnType<typeof clinicWithPatient>>;

    /** Inserts one entry with raw SQL; `columns` override the valid defaults of its table. */
    const insertEntry = async (
      client: PrismaClient,
      table: string,
      parts: Parts,
      columns: Record<string, string | null> = {},
    ): Promise<string> => {
      const defaults: Record<string, Record<string, string | null>> = {
        patient_allergies: {
          substance: 'Penicillin',
          category: 'medication',
          severity: 'severe',
          status: 'active',
        },
        patient_conditions: { description: 'Asthma', status: 'active' },
        patient_medications: { generic_name: 'Salbutamol', status: 'current' },
        patient_history_entries: {
          category: 'surgery',
          description: 'Appendectomy',
          status: 'recorded',
        },
      };
      const row: Record<string, string | null> = {
        tenant_id: parts.tenantId,
        patient_id: parts.patientId,
        created_by_membership_id: parts.membershipId,
        updated_by_membership_id: parts.membershipId,
        ...defaults[table],
        ...columns,
      };
      const names = Object.keys(row);
      const inserted = await client.$queryRawUnsafe<{ id: string }[]>(
        `INSERT INTO ${table} (id, ${names.join(', ')}, updated_at)
         VALUES (gen_random_uuid(), ${names.map((_, index) => `$${index + 1}`).join(', ')}, now())
         RETURNING id`,
        ...Object.values(row),
      );
      return inserted[0]!.id;
    };
    const TABLES = [
      'patient_allergies',
      'patient_conditions',
      'patient_medications',
      'patient_history_entries',
    ];

    it('the five models are in the tenant registry', async () => {
      const { TENANT_OWNED_MODELS } =
        await import('../src/prisma/tenant-owned-models.js');
      expect(TENANT_OWNED_MODELS).toEqual(
        expect.arrayContaining([
          'PatientAllergy',
          'PatientAllergyAssessment',
          'PatientCondition',
          'PatientMedication',
          'PatientHistoryEntry',
        ]),
      );
    });

    it('composite foreign keys refuse another clinic’s patient or author', async () => {
      const a = await clinicWithPatient('summary-a');
      const b = await clinicWithPatient('summary-b');
      for (const table of TABLES) {
        await expect(
          insertEntry(owner, table, { ...a, patientId: b.patientId }),
          table,
        ).rejects.toThrow(/foreign key|23503/i);
        await expect(
          insertEntry(owner, table, { ...a, membershipId: b.membershipId }),
          table,
        ).rejects.toThrow(/foreign key|23503/i);
      }
      await expect(
        owner.$executeRawUnsafe(
          `INSERT INTO patient_allergy_assessments (id, tenant_id, patient_id) VALUES (gen_random_uuid(), $1::uuid, $2::uuid)`,
          a.tenantId,
          b.patientId,
        ),
      ).rejects.toThrow(/foreign key|23503/i);
    });

    it('checks refuse impossible entries', async () => {
      const parts = await clinicWithPatient('summary-checks');
      const refusals: [string, Record<string, string | null>][] = [
        ['patient_allergies', { substance: '  ' }],
        ['patient_allergies', { onset: '2020-13' }],
        ['patient_allergies', { onset: '1899' }],
        ['patient_allergies', { onset: '2020-5' }],
        ['patient_allergies', { status: 'inactive' }],
        ['patient_allergies', { status_reason: 'Why' }],
        [
          'patient_allergies',
          { status: 'entered_in_error', status_reason: ' ' },
        ],
        ['patient_conditions', { icd10_code: 'diabetes' }],
        ['patient_conditions', { resolved_on: '2020' }],
        ['patient_conditions', { status: 'resolved', status_reason: 'x' }],
        ['patient_medications', { generic_name: '' }],
        ['patient_medications', { stopped_on: '2020' }],
        ['patient_history_entries', { relative: 'Mother' }],
        ['patient_history_entries', { description: ' ' }],
        ['patient_history_entries', { occurred_on: '2020-05-32' }],
      ];
      for (const [table, columns] of refusals) {
        await expect(
          insertEntry(owner, table, parts, columns),
          `${table} ${JSON.stringify(columns)}`,
        ).rejects.toThrow(/check|23514/i);
      }
      await insertEntry(owner, 'patient_allergies', parts, {
        status: 'inactive',
        status_reason: 'Tolerated',
        onset: '2020-05-31',
      });
      await insertEntry(owner, 'patient_conditions', parts, {
        status: 'resolved',
        resolved_on: '2020',
      });
      await insertEntry(owner, 'patient_medications', parts, {
        status: 'stopped',
        stopped_on: '2021-01',
      });
      await insertEntry(owner, 'patient_history_entries', parts, {
        category: 'family',
        relative: 'Mother',
      });
      await expect(
        owner.$executeRawUnsafe(
          `INSERT INTO patient_allergy_assessments (id, tenant_id, patient_id, no_known_allergies_at)
           VALUES (gen_random_uuid(), $1::uuid, $2::uuid, now())`,
          parts.tenantId,
          parts.patientId,
        ),
      ).rejects.toThrow(/check|23514/i);
    });

    it('one active allergy per substance and one active condition per description, ignoring case', async () => {
      const parts = await clinicWithPatient('summary-unique');
      await insertEntry(app, 'patient_allergies', parts);
      await expect(
        insertEntry(app, 'patient_allergies', parts, {
          substance: 'PENICILLIN',
        }),
      ).rejects.toThrow(/unique|23505/i);
      await insertEntry(app, 'patient_allergies', parts, {
        status: 'inactive',
        status_reason: 'x',
      });
      await insertEntry(app, 'patient_conditions', parts);
      await expect(
        insertEntry(app, 'patient_conditions', parts, {
          description: 'asthma',
        }),
      ).rejects.toThrow(/unique|23505/i);
      await insertEntry(app, 'patient_conditions', parts, {
        status: 'resolved',
      });
      // Medications and history have no such rule: the same drug may be taken twice.
      await insertEntry(app, 'patient_medications', parts);
      await insertEntry(app, 'patient_medications', parts);
      await expect(
        app.$executeRawUnsafe(
          `INSERT INTO patient_allergy_assessments (id, tenant_id, patient_id) VALUES
             (gen_random_uuid(), $1::uuid, $2::uuid), (gen_random_uuid(), $1::uuid, $2::uuid)`,
          parts.tenantId,
          parts.patientId,
        ),
      ).rejects.toThrow(/unique|23505/i);
    });

    it('the runtime role changes only the lifecycle of an entry, never its content, and never deletes one', async () => {
      const parts = await clinicWithPatient('summary-grants');
      const contentColumns: Record<string, string[]> = {
        patient_allergies: [
          'substance',
          'category',
          'reaction',
          'severity',
          'onset',
          'notes',
          'patient_id',
          'created_by_membership_id',
          'created_at',
        ],
        patient_conditions: ['description', 'icd10_code', 'onset', 'notes'],
        patient_medications: [
          'generic_name',
          'brand_name',
          'strength',
          'instructions',
          'started_on',
          'notes',
        ],
        patient_history_entries: [
          'category',
          'description',
          'relative',
          'occurred_on',
          'notes',
        ],
      };
      for (const table of TABLES) {
        await insertEntry(app, table, parts);
        for (const column of contentColumns[table]!) {
          const statement = `UPDATE ${table} SET ${column} = ${column}`;
          await expect(
            app.$executeRawUnsafe(statement),
            statement,
          ).rejects.toThrow(/permission denied|42501/i);
        }
        await expect(
          app.$executeRawUnsafe(`DELETE FROM ${table}`),
          table,
        ).rejects.toThrow(/permission denied|42501/i);
        await app.$executeRawUnsafe(
          `UPDATE ${table} SET status = 'entered_in_error', status_reason = 'x', version = version + 1,
             updated_by_membership_id = $1::uuid, updated_at = now()`,
          parts.membershipId,
        );
      }
      await app.$executeRawUnsafe(
        `UPDATE patient_conditions SET resolved_on = NULL`,
      );
      await app.$executeRawUnsafe(
        `UPDATE patient_medications SET stopped_on = NULL`,
      );
      await expect(
        app.$executeRawUnsafe(`DELETE FROM patient_allergy_assessments`),
      ).rejects.toThrow(/permission denied|42501/i);
    });
  });
});
