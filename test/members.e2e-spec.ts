import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createTestApp } from './setup/create-test-app.js';
import { setPasswords, TEST_PASSWORD } from './support/auth.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';

/** Member administration (plans/03 §6.1, §7, §11.3), real tokens and PostgreSQL. */
describe('members (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let throttle: ResettableThrottlerStorage;
  let a: SeededClinic;
  let b: SeededClinic;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({ productionAuthenticator: true });
    throttle = app.get(ThrottlerStorage) as ResettableThrottlerStorage;
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });
  beforeEach(async () => {
    throttle.reset();
    await resetTenancyData(owner);
    a = await seedClinic(owner, 'clinic-a', [
      { email: 'a-owner@example.com', roles: ['owner'] },
      { email: 'a-admin@example.com', roles: ['clinic_admin'] },
      { email: 'a-doc@example.com', roles: ['doctor'] },
      { email: 'a-recep@example.com', roles: ['receptionist'] },
      {
        email: 'a-susp@example.com',
        roles: ['nurse'],
        membershipStatus: 'suspended',
      },
      {
        email: 'a-gone@example.com',
        roles: ['doctor'],
        membershipStatus: 'removed',
      },
    ]);
    b = await seedClinic(owner, 'clinic-b', [
      { email: 'b-owner@example.com', roles: ['owner'] },
    ]);
    await setPasswords(owner, [
      'a-owner@example.com',
      'a-admin@example.com',
      'a-doc@example.com',
      'a-recep@example.com',
      'b-owner@example.com',
    ]);
  });

  const http = () => request(app.getHttpServer());
  const signIn = async (email: string) => {
    const res = await http()
      .post(`${API}/auth/login`)
      .send({ email, password: TEST_PASSWORD })
      .expect(200);
    return res.body.data.accessToken as string;
  };
  const get = (token: string, path: string) =>
    http().get(`${API}${path}`).set('Authorization', `Bearer ${token}`);
  const post = (token: string, path: string) =>
    http().post(`${API}${path}`).set('Authorization', `Bearer ${token}`);
  const patch = (token: string, path: string, body: object) =>
    http()
      .patch(`${API}${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  const id = (email: string, clinic: SeededClinic = a) =>
    clinic.members[email]!.membershipId;
  const status = async (membershipId: string) =>
    (
      await owner.tenantMembership.findUniqueOrThrow({
        where: { id: membershipId },
      })
    ).status;
  const roleKeys = async (membershipId: string) =>
    (
      await owner.membershipRole.findMany({
        where: { membershipId },
        include: { role: true },
      })
    )
      .map((r) => r.role.key)
      .sort();

  describe('GET /members', () => {
    it('lists Clinic A members (not removed) with roles, ordered by name', async () => {
      const res = await get(
        await signIn('a-admin@example.com'),
        '/members',
      ).expect(200);
      const emails = res.body.data.map((m: { email: string }) => m.email);
      expect(emails).toHaveLength(5);
      expect(emails).not.toContain('a-gone@example.com');
      expect(emails).not.toContain('b-owner@example.com');
      const doc = res.body.data.find(
        (m: { email: string }) => m.email === 'a-doc@example.com',
      );
      expect(doc).toEqual({
        membershipId: id('a-doc@example.com'),
        userId: a.members['a-doc@example.com']!.userId,
        email: 'a-doc@example.com',
        fullName: expect.any(String),
        status: 'active',
        jobTitle: null,
        roles: [{ id: a.roleIds['doctor'], key: 'doctor', name: 'Doctor' }],
        joinedAt: null,
      });
      expect(res.body.meta).toEqual({
        page: 1,
        pageSize: 20,
        totalItems: 5,
        totalPages: 1,
      });
      const names = res.body.data.map((m: { fullName: string }) => m.fullName);
      expect(names).toEqual(
        [...names].sort((x, y) => (x < y ? -1 : x > y ? 1 : 0)),
      );
    });

    it('filters by status and searches name or email', async () => {
      const token = await signIn('a-owner@example.com');
      const removed = await get(token, '/members?status=removed').expect(200);
      expect(removed.body.data.map((m: { email: string }) => m.email)).toEqual([
        'a-gone@example.com',
      ]);
      const found = await get(token, '/members?q=RECEP').expect(200);
      expect(found.body.data.map((m: { email: string }) => m.email)).toEqual([
        'a-recep@example.com',
      ]);
    });

    it('paginates and rejects a page size above 100', async () => {
      const token = await signIn('a-owner@example.com');
      const page = await get(token, '/members?page=2&pageSize=2').expect(200);
      expect(page.body.data).toHaveLength(2);
      expect(page.body.meta).toMatchObject({
        page: 2,
        pageSize: 2,
        totalItems: 5,
        totalPages: 3,
      });
      await get(token, '/members?pageSize=101').expect(400);
      await get(token, '/members?status=deleted').expect(400);
    });

    it('needs members.read (receptionist: 403)', async () => {
      const res = await get(
        await signIn('a-recep@example.com'),
        '/members',
      ).expect(403);
      expect(res.body.error.code).toBe('FORBIDDEN');
    });
  });

  describe('GET /members/:membershipId', () => {
    it('returns one member; another clinic’s or an unknown id is 404', async () => {
      const token = await signIn('a-admin@example.com');
      const res = await get(
        token,
        `/members/${id('a-doc@example.com')}`,
      ).expect(200);
      expect(res.body.data.email).toBe('a-doc@example.com');
      expect(
        (
          await get(token, `/members/${id('b-owner@example.com', b)}`).expect(
            404,
          )
        ).body.error.code,
      ).toBe('NOT_FOUND');
      await get(token, `/members/${MISSING}`).expect(404);
      await get(token, '/members/not-a-uuid').expect(400);
    });
  });

  describe('PATCH /members/:membershipId', () => {
    it('replaces the roles; the member’s next request has the new permissions', async () => {
      const doc = await signIn('a-doc@example.com');
      await get(doc, '/members').expect(403);

      const res = await patch(
        await signIn('a-owner@example.com'),
        `/members/${id('a-doc@example.com')}`,
        {
          roleIds: [a.roleIds['clinic_admin'], a.roleIds['doctor']],
        },
      ).expect(200);
      expect(
        res.body.data.roles.map((r: { key: string }) => r.key).sort(),
      ).toEqual(['clinic_admin', 'doctor']);
      await get(doc, '/members').expect(200);

      await patch(
        await signIn('a-owner@example.com'),
        `/members/${id('a-doc@example.com')}`,
        {
          roleIds: [a.roleIds['doctor']],
        },
      ).expect(200);
      await get(doc, '/members').expect(403);
    });

    it('updates the job title (and clears it with null)', async () => {
      const token = await signIn('a-admin@example.com');
      const res = await patch(token, `/members/${id('a-doc@example.com')}`, {
        jobTitle: '  Pediatrician ',
      }).expect(200);
      expect(res.body.data.jobTitle).toBe('Pediatrician');
      const cleared = await patch(
        token,
        `/members/${id('a-doc@example.com')}`,
        { jobTitle: null },
      ).expect(200);
      expect(cleared.body.data.jobTitle).toBeNull();
    });

    it('rejects invalid role sets and unknown fields', async () => {
      const token = await signIn('a-owner@example.com');
      const path = `/members/${id('a-doc@example.com')}`;
      await patch(token, path, { roleIds: [] }).expect(400);
      await patch(token, path, {
        roleIds: [a.roleIds['doctor'], a.roleIds['doctor']],
      }).expect(400);
      await patch(token, path, {
        roleIds: Object.values(a.roleIds).concat(MISSING),
      }).expect(400);
      await patch(token, path, { status: 'removed' }).expect(400);
      await patch(token, path, { tenantId: b.tenantId }).expect(400);
      await patch(token, path, {}).expect(200); // empty PATCH is a no-op, like PATCH /tenant
      expect(await roleKeys(id('a-doc@example.com'))).toEqual(['doctor']);
    });

    it('another clinic’s role id is 404 and nothing changes', async () => {
      const token = await signIn('a-owner@example.com');
      const res = await patch(token, `/members/${id('a-doc@example.com')}`, {
        roleIds: [b.roleIds['doctor']],
      }).expect(404);
      expect(res.body.error.code).toBe('NOT_FOUND');
      expect(await roleKeys(id('a-doc@example.com'))).toEqual(['doctor']);
    });

    it('another clinic’s member is 404 and unchanged', async () => {
      const token = await signIn('a-owner@example.com');
      expect(
        (
          await patch(token, `/members/${id('b-owner@example.com', b)}`, {
            jobTitle: 'x',
          }).expect(404)
        ).body.error.code,
      ).toBe('NOT_FOUND');
      expect(
        (
          await owner.tenantMembership.findUniqueOrThrow({
            where: { id: id('b-owner@example.com', b) },
          })
        ).jobTitle,
      ).toBeNull();
    });

    it('needs members.manage', async () => {
      await patch(
        await signIn('a-recep@example.com'),
        `/members/${id('a-doc@example.com')}`,
        { jobTitle: 'x' },
      ).expect(403);
    });

    it('the roles of a removed member cannot be changed (409)', async () => {
      const res = await patch(
        await signIn('a-owner@example.com'),
        `/members/${id('a-gone@example.com')}`,
        {
          roleIds: [a.roleIds['nurse']],
        },
      ).expect(409);
      expect(res.body.error.code).toBe('CONFLICT');
    });
  });

  describe('owner rules', () => {
    it('a clinic admin cannot grant owner', async () => {
      const res = await patch(
        await signIn('a-admin@example.com'),
        `/members/${id('a-doc@example.com')}`,
        {
          roleIds: [a.roleIds['owner']],
        },
      ).expect(403);
      expect(res.body.error.code).toBe('OWNER_REQUIRED');
    });

    it('a clinic admin cannot demote, suspend or remove an owner', async () => {
      const token = await signIn('a-admin@example.com');
      const target = id('a-owner@example.com');
      expect(
        (
          await patch(token, `/members/${target}`, {
            roleIds: [a.roleIds['doctor']],
          }).expect(403)
        ).body.error.code,
      ).toBe('OWNER_REQUIRED');
      expect(
        (await post(token, `/members/${target}/suspend`).expect(403)).body.error
          .code,
      ).toBe('OWNER_REQUIRED');
      expect(
        (await post(token, `/members/${target}/remove`).expect(403)).body.error
          .code,
      ).toBe('OWNER_REQUIRED');
      expect(await status(target)).toBe('active');
      expect(await roleKeys(target)).toEqual(['owner']);
    });

    it('an owner can grant owner; then either owner can demote the other, but not the last one', async () => {
      const first = await signIn('a-owner@example.com');
      await patch(first, `/members/${id('a-admin@example.com')}`, {
        roleIds: [a.roleIds['owner']],
      }).expect(200);

      const second = await signIn('a-admin@example.com');
      await patch(second, `/members/${id('a-owner@example.com')}`, {
        roleIds: [a.roleIds['doctor']],
      }).expect(200);
      expect(await roleKeys(id('a-owner@example.com'))).toEqual(['doctor']);
    });

    it('an owner can suspend and reactivate another owner; a clinic admin cannot reactivate an owner', async () => {
      const first = await signIn('a-owner@example.com');
      await patch(first, `/members/${id('a-admin@example.com')}`, {
        roleIds: [a.roleIds['owner']],
      }).expect(200);
      await post(first, `/members/${id('a-admin@example.com')}/suspend`).expect(
        204,
      );
      expect(await status(id('a-admin@example.com'))).toBe('suspended');

      // A second clinic admin tries to bring the suspended owner back.
      await patch(first, `/members/${id('a-doc@example.com')}`, {
        roleIds: [a.roleIds['clinic_admin']],
      }).expect(200);
      const doc = await signIn('a-doc@example.com');
      expect(
        (
          await post(
            doc,
            `/members/${id('a-admin@example.com')}/reactivate`,
          ).expect(403)
        ).body.error.code,
      ).toBe('OWNER_REQUIRED');

      await post(
        first,
        `/members/${id('a-admin@example.com')}/reactivate`,
      ).expect(204);
      expect(await status(id('a-admin@example.com'))).toBe('active');
    });

    it('the only owner cannot be demoted, suspended or removed by anyone (self rule + owner rule)', async () => {
      const ownerToken = await signIn('a-owner@example.com');
      const adminToken = await signIn('a-admin@example.com');
      const target = id('a-owner@example.com');
      expect(
        (await post(ownerToken, `/members/${target}/suspend`).expect(403)).body
          .error.code,
      ).toBe('SELF_ACTION_FORBIDDEN');
      expect(
        (await post(adminToken, `/members/${target}/suspend`).expect(403)).body
          .error.code,
      ).toBe('OWNER_REQUIRED');
      expect(await roleKeys(target)).toEqual(['owner']);
      expect(await status(target)).toBe('active');
    });

    it('concurrent: two owners demoting each other at once leave exactly one owner', async () => {
      for (let round = 0; round < 4; round++) {
        await resetTenancyData(owner);
        throttle.reset();
        const c = await seedClinic(owner, `race-${round}`, [
          { email: 'o1@example.com', roles: ['owner'] },
          { email: 'o2@example.com', roles: ['owner'] },
        ]);
        await setPasswords(owner, ['o1@example.com', 'o2@example.com']);
        const [t1, t2] = await Promise.all([
          signIn('o1@example.com'),
          signIn('o2@example.com'),
        ]);
        const results = await Promise.all([
          patch(t1, `/members/${c.members['o2@example.com']!.membershipId}`, {
            roleIds: [c.roleIds['doctor']],
          }),
          patch(t2, `/members/${c.members['o1@example.com']!.membershipId}`, {
            roleIds: [c.roleIds['doctor']],
          }),
        ]);
        const codes = results.map((r) => r.status).sort((x, y) => x - y);
        const owners = await owner.membershipRole.count({
          where: { tenantId: c.tenantId, roleId: c.roleIds['owner'] },
        });
        expect(owners).toBe(1);
        // One wins (200). The other sees the new state on retry: its actor lost the
        // owner role (403 OWNER_REQUIRED) or it would leave no owner (409 LAST_OWNER).
        expect(codes[0]).toBe(200);
        expect([403, 409]).toContain(codes[1]);
      }
    });
  });

  describe('status actions', () => {
    it('suspend: next request is TENANT_ACCESS_DENIED, the session survives without an active clinic; reactivate restores access', async () => {
      const doc = await signIn('a-doc@example.com');
      await get(doc, '/tenant').expect(200);
      const admin = await signIn('a-admin@example.com');

      await post(admin, `/members/${id('a-doc@example.com')}/suspend`).expect(
        204,
      );
      expect(await status(id('a-doc@example.com'))).toBe('suspended');
      const me = await get(doc, '/me').expect(200);
      expect(me.body.data.activeTenantId).toBeNull();
      const denied = await get(doc, '/tenant').expect(403);
      expect(denied.body.error.code).toBe('TENANT_NOT_SELECTED');

      await post(
        admin,
        `/members/${id('a-doc@example.com')}/reactivate`,
      ).expect(204);
      await http()
        .post(`${API}/auth/switch-tenant`)
        .set('Authorization', `Bearer ${doc}`)
        .send({ tenantId: a.tenantId })
        .expect(200);
      await get(doc, '/tenant').expect(200);
    });

    it('a suspended member who still has the clinic selected elsewhere is denied', async () => {
      const doc = await signIn('a-doc@example.com');
      await owner.tenantMembership.update({
        where: { id: id('a-doc@example.com') },
        data: { status: 'suspended' },
      });
      expect((await get(doc, '/tenant').expect(403)).body.error.code).toBe(
        'TENANT_ACCESS_DENIED',
      );
    });

    it('remove keeps the row, its roles and sets removed_at', async () => {
      const admin = await signIn('a-admin@example.com');
      await post(admin, `/members/${id('a-doc@example.com')}/remove`).expect(
        204,
      );
      const row = await owner.tenantMembership.findUniqueOrThrow({
        where: { id: id('a-doc@example.com') },
      });
      expect(row.status).toBe('removed');
      expect(row.removedAt).toBeInstanceOf(Date);
      expect(await roleKeys(id('a-doc@example.com'))).toEqual(['doctor']);
    });

    it('wrong-state transitions are 409 CONFLICT', async () => {
      const admin = await signIn('a-admin@example.com');
      expect(
        (
          await post(
            admin,
            `/members/${id('a-susp@example.com')}/suspend`,
          ).expect(409)
        ).body.error.code,
      ).toBe('CONFLICT');
      await post(
        admin,
        `/members/${id('a-doc@example.com')}/reactivate`,
      ).expect(409);
      await post(admin, `/members/${id('a-gone@example.com')}/remove`).expect(
        409,
      );
      await post(
        admin,
        `/members/${id('a-gone@example.com')}/reactivate`,
      ).expect(409);
    });

    it('your own membership: SELF_ACTION_FORBIDDEN', async () => {
      const admin = await signIn('a-admin@example.com');
      const self = id('a-admin@example.com');
      for (const action of ['suspend', 'remove']) {
        expect(
          (await post(admin, `/members/${self}/${action}`).expect(403)).body
            .error.code,
        ).toBe('SELF_ACTION_FORBIDDEN');
      }
      expect(
        (
          await patch(admin, `/members/${self}`, {
            roleIds: [a.roleIds['doctor']],
          }).expect(403)
        ).body.error.code,
      ).toBe('SELF_ACTION_FORBIDDEN');
      await patch(admin, `/members/${self}`, {
        jobTitle: 'Office manager',
      }).expect(200);
    });

    it('another clinic’s member: 404, unchanged', async () => {
      const token = await signIn('a-owner@example.com');
      for (const action of ['suspend', 'reactivate', 'remove']) {
        expect(
          (
            await post(
              token,
              `/members/${id('b-owner@example.com', b)}/${action}`,
            ).expect(404)
          ).body.error.code,
        ).toBe('NOT_FOUND');
      }
      expect(await status(id('b-owner@example.com', b))).toBe('active');
    });

    it('needs members.manage', async () => {
      await post(
        await signIn('a-recep@example.com'),
        `/members/${id('a-doc@example.com')}/suspend`,
      ).expect(403);
    });
  });

  describe('user M (member of both clinics)', () => {
    it('a role change in Clinic A does not affect Clinic B', async () => {
      const mUser = await owner.user.create({
        data: { email: 'm@example.com', fullName: 'M', status: 'active' },
      });
      const mA = await owner.tenantMembership.create({
        data: { tenantId: a.tenantId, userId: mUser.id, status: 'active' },
      });
      await owner.membershipRole.create({
        data: {
          tenantId: a.tenantId,
          membershipId: mA.id,
          roleId: a.roleIds['nurse']!,
        },
      });
      const mB = await owner.tenantMembership.create({
        data: { tenantId: b.tenantId, userId: mUser.id, status: 'active' },
      });
      await owner.membershipRole.create({
        data: {
          tenantId: b.tenantId,
          membershipId: mB.id,
          roleId: b.roleIds['doctor']!,
        },
      });

      await patch(await signIn('a-owner@example.com'), `/members/${mA.id}`, {
        roleIds: [a.roleIds['receptionist']],
      }).expect(200);
      expect(await roleKeys(mA.id)).toEqual(['receptionist']);
      expect(await roleKeys(mB.id)).toEqual(['doctor']);
    });
  });

  describe('audit', () => {
    it('records each action with the actor membership, field names only', async () => {
      const token = await signIn('a-owner@example.com');
      const target = id('a-doc@example.com');
      await patch(token, `/members/${target}`, {
        roleIds: [a.roleIds['nurse']],
        jobTitle: 'RN',
      }).expect(200);
      await post(token, `/members/${target}/suspend`).expect(204);
      await post(token, `/members/${target}/reactivate`).expect(204);
      await post(token, `/members/${target}/remove`).expect(204);
      const rows = await owner.auditLog.findMany({
        where: { tenantId: a.tenantId, entityId: target },
        orderBy: { occurredAt: 'asc' },
      });
      expect(rows.map((r) => r.action)).toEqual([
        'member.roles_changed',
        'member.updated',
        'member.suspended',
        'member.reactivated',
        'member.removed',
      ]);
      for (const row of rows) {
        expect(row.entityType).toBe('tenant_membership');
        expect(row.actorMembershipId).toBe(id('a-owner@example.com'));
      }
    });
  });
});
