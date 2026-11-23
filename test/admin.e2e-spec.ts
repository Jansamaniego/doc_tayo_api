import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { grantPlatformAdmin } from '../src/modules/admin/grant-platform-admin.js';
import { createTestApp } from './setup/create-test-app.js';
import {
  createActiveUser,
  setPasswords,
  TEST_PASSWORD,
  type TestUser,
} from './support/auth.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import { deliverMail, mailbox } from './support/mail.js';
import { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';

/** Platform administration (plans/03 §6.5, §7.4, §11.6). */
describe('platform admin (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let admin: TestUser;
  let a: SeededClinic;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({ productionAuthenticator: true });
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });
  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    await resetTenancyData(owner);
    mailbox(app).clear();
    admin = await createActiveUser(owner, 'ops@doctayo.test', {
      fullName: 'Ops',
    });
    await owner.user.update({
      where: { id: admin.id },
      data: { platformRole: 'platform_admin' },
    });
    a = await seedClinic(owner, 'clinic-a', [
      { email: 'a-owner@example.com', roles: ['owner'] },
      { email: 'a-recep@example.com', roles: ['receptionist'] },
    ]);
    await setPasswords(owner, ['a-owner@example.com', 'a-recep@example.com']);
  });

  const http = () => request(app.getHttpServer());
  const login = (email: string) =>
    http().post(`${API}/auth/login`).send({ email, password: TEST_PASSWORD });
  const signIn = async (email = admin.email) =>
    (await login(email).expect(200)).body.data.accessToken as string;
  const as = (token: string) => ({
    get: (path: string) =>
      http().get(`${API}${path}`).set('Authorization', `Bearer ${token}`),
    post: (path: string, body: object = {}) =>
      http()
        .post(`${API}${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
    patch: (path: string, body: object) =>
      http()
        .patch(`${API}${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body),
  });
  const newTenant = {
    name: 'Bayview Clinic',
    slug: 'bayview-clinic',
    ownerEmail: 'Owner@Bayview.test',
    ownerFullName: 'Dr. Bay',
  };

  describe('access', () => {
    const routes: ['get' | 'post' | 'patch', string, object?][] = [
      ['post', '/admin/tenants', newTenant],
      ['get', '/admin/tenants'],
      ['get', `/admin/tenants/${MISSING}`],
      ['patch', `/admin/tenants/${MISSING}/status`, { status: 'suspended' }],
      ['get', '/admin/users'],
      ['get', `/admin/users/${MISSING}`],
      ['patch', `/admin/users/${MISSING}/status`, { status: 'deactivated' }],
    ];

    it('a clinic owner (not a platform admin) gets 403 on every admin route', async () => {
      const token = await signIn('a-owner@example.com');
      for (const [method, path, body] of routes) {
        const res = await http()
          [method](`${API}${path}`)
          .set('Authorization', `Bearer ${token}`)
          .send(body)
          .expect(403);
        expect(res.body.error.code).toBe('FORBIDDEN');
      }
    });

    it('anonymous gets 401', async () => {
      await http().get(`${API}/admin/tenants`).expect(401);
    });

    it('needs no active clinic, and losing the role applies on the next request', async () => {
      const token = await signIn();
      await as(token).get('/admin/tenants').expect(200);
      await owner.user.update({
        where: { id: admin.id },
        data: { platformRole: 'none' },
      });
      await as(token).get('/admin/tenants').expect(403);
    });

    it('the platform role grants nothing on tenant routes', async () => {
      const token = await signIn();
      expect((await as(token).get('/tenant').expect(403)).body.error.code).toBe(
        'TENANT_NOT_SELECTED',
      );
      const res = await as(token)
        .post('/auth/switch-tenant', { tenantId: a.tenantId })
        .expect(403);
      expect(res.body.error.code).toBe('TENANT_ACCESS_DENIED');
    });
  });

  describe('tenants', () => {
    it('POST /admin/tenants onboards a clinic (owner pending with a setup email), audited with the admin as actor', async () => {
      const token = await signIn();
      const res = await as(token).post('/admin/tenants', newTenant).expect(201);
      expect(res.body.data).toMatchObject({
        name: 'Bayview Clinic',
        slug: 'bayview-clinic',
        status: 'active',
        timezone: 'Asia/Manila',
      });
      const tenantId = res.body.data.id as string;
      expect(await owner.role.count({ where: { tenantId } })).toBe(5);
      expect(await owner.branch.count({ where: { tenantId } })).toBe(1);
      const ownerUser = await owner.user.findUniqueOrThrow({
        where: { email: 'owner@bayview.test' },
      });
      expect(ownerUser.status).toBe('pending');
      await deliverMail(app);
      expect(mailbox(app).mails.map((m) => m.to[0]!.address)).toEqual([
        'owner@bayview.test',
      ]);
      const audit = await owner.auditLog.findFirstOrThrow({
        where: { action: 'tenant.created', tenantId },
      });
      expect(audit.actorUserId).toBe(admin.id);
    });

    it('a taken slug is 409; an invalid body is 400', async () => {
      const token = await signIn();
      await as(token).post('/admin/tenants', newTenant).expect(201);
      expect(
        (
          await as(token)
            .post('/admin/tenants', {
              ...newTenant,
              ownerEmail: 'x@bayview.test',
            })
            .expect(409)
        ).body.error.code,
      ).toBe('CONFLICT_UNIQUE');
      await as(token)
        .post('/admin/tenants', { ...newTenant, slug: 'Not A Slug' })
        .expect(400);
      await as(token)
        .post('/admin/tenants', { ...newTenant, ownerEmail: 'nope' })
        .expect(400);
      await as(token)
        .post('/admin/tenants', { ...newTenant, extra: true })
        .expect(400);
    });

    it('GET /admin/tenants lists clinics with member counts; filters by status and searches name or slug', async () => {
      const token = await signIn();
      await as(token).post('/admin/tenants', newTenant).expect(201);
      const all = await as(token).get('/admin/tenants').expect(200);
      expect(all.body.meta.totalItems).toBe(2);
      const clinicA = all.body.data.find(
        (t: { slug: string }) => t.slug === 'clinic-a',
      );
      expect(clinicA).toMatchObject({
        id: a.tenantId,
        status: 'active',
        memberCount: 2,
      });
      expect(
        (await as(token).get('/admin/tenants?q=BAY').expect(200)).body.data.map(
          (t: { slug: string }) => t.slug,
        ),
      ).toEqual(['bayview-clinic']);
      expect(
        (await as(token).get('/admin/tenants?status=suspended').expect(200))
          .body.data,
      ).toEqual([]);
    });

    it('GET /admin/tenants/:id shows the owners; unknown id is 404', async () => {
      const token = await signIn();
      const res = await as(token)
        .get(`/admin/tenants/${a.tenantId}`)
        .expect(200);
      expect(res.body.data.owners).toEqual([
        {
          userId: a.members['a-owner@example.com']!.userId,
          fullName: expect.any(String),
          email: 'a-owner@example.com',
        },
      ]);
      await as(token).get(`/admin/tenants/${MISSING}`).expect(404);
    });

    it('PATCH status: suspend, reactivate, deactivate; members see the effect; disallowed transitions are 409', async () => {
      const token = await signIn();
      const clinicOwner = await signIn('a-owner@example.com');
      const status = (value: string) =>
        as(token).patch(`/admin/tenants/${a.tenantId}/status`, {
          status: value,
        });

      await status('suspended').expect(204);
      expect(
        (await as(clinicOwner).get('/tenant').expect(403)).body.error.code,
      ).toBe('TENANT_SUSPENDED');
      await status('suspended').expect(409);
      await status('active').expect(204);
      await as(clinicOwner).get('/tenant').expect(200);
      await status('deactivated').expect(204);
      expect(
        (await as(clinicOwner).get('/tenant').expect(403)).body.error.code,
      ).toBe('TENANT_DEACTIVATED');
      expect((await status('active').expect(409)).body.error.code).toBe(
        'CONFLICT',
      );
      await status('archived').expect(400);
      await as(token)
        .patch(`/admin/tenants/${MISSING}/status`, { status: 'suspended' })
        .expect(404);
      const audits = await owner.auditLog.findMany({
        where: { tenantId: a.tenantId, entityType: 'tenant' },
        orderBy: { occurredAt: 'asc' },
      });
      expect(audits.map((x) => [x.action, x.actorUserId])).toEqual([
        ['tenant.suspended', admin.id],
        ['tenant.reactivated', admin.id],
        ['tenant.deactivated', admin.id],
      ]);
    });
  });

  describe('users', () => {
    it('GET /admin/users searches by email or name; GET one; unknown 404', async () => {
      const token = await signIn();
      const res = await as(token).get('/admin/users?q=recep').expect(200);
      expect(res.body.data).toEqual([
        {
          id: a.members['a-recep@example.com']!.userId,
          email: 'a-recep@example.com',
          fullName: expect.any(String),
          status: 'active',
          platformRole: 'none',
          membershipCount: 1,
        },
      ]);
      await as(token)
        .get(`/admin/users/${a.members['a-recep@example.com']!.userId}`)
        .expect(200);
      await as(token).get(`/admin/users/${MISSING}`).expect(404);
      const text = JSON.stringify(res.body);
      expect(text).not.toMatch(/passwordHash|password_hash/);
    });

    it('deactivate ends every session and blocks sign-in; reactivate restores it; audited', async () => {
      const token = await signIn();
      const recep = await signIn('a-recep@example.com');
      const userId = a.members['a-recep@example.com']!.userId;

      await as(token)
        .patch(`/admin/users/${userId}/status`, { status: 'deactivated' })
        .expect(204);
      await as(recep).get('/me').expect(401);
      await login('a-recep@example.com').expect(401);
      const sessions = await owner.session.findMany({ where: { userId } });
      expect(
        sessions.every((s) => s.revokedReason === 'user_deactivated'),
      ).toBe(true);

      await as(token)
        .patch(`/admin/users/${userId}/status`, { status: 'active' })
        .expect(204);
      await login('a-recep@example.com').expect(200);
      const audits = await owner.auditLog.findMany({
        where: {
          entityId: userId,
          action: { in: ['user.deactivated', 'user.reactivated'] },
        },
        orderBy: { occurredAt: 'asc' },
      });
      expect(audits.map((x) => [x.action, x.actorUserId, x.tenantId])).toEqual([
        ['user.deactivated', admin.id, null],
        ['user.reactivated', admin.id, null],
      ]);
    });

    it('a pending user cannot be activated here; same-status changes are 409; own status is forbidden', async () => {
      const token = await signIn();
      const pending = await owner.user.create({
        data: { email: 'p@example.com', fullName: 'P', status: 'pending' },
      });
      expect(
        (
          await as(token)
            .patch(`/admin/users/${pending.id}/status`, { status: 'active' })
            .expect(409)
        ).body.error.code,
      ).toBe('CONFLICT');
      await as(token)
        .patch(
          `/admin/users/${a.members['a-recep@example.com']!.userId}/status`,
          { status: 'active' },
        )
        .expect(409);
      expect(
        (
          await as(token)
            .patch(`/admin/users/${admin.id}/status`, { status: 'deactivated' })
            .expect(403)
        ).body.error.code,
      ).toBe('SELF_ACTION_FORBIDDEN');
      await as(token)
        .patch(`/admin/users/${MISSING}/status`, { status: 'deactivated' })
        .expect(404);
      await as(token)
        .patch(`/admin/users/${pending.id}/status`, { status: 'pending' })
        .expect(400);
    });
  });

  describe('grantPlatformAdmin (npm run admin:grant)', () => {
    it('grants the role, is idempotent, audits once, and refuses an unknown email', async () => {
      const user = await createActiveUser(owner, 'new.ops@doctayo.test');
      expect(await grantPlatformAdmin(app, ' New.Ops@doctayo.test ')).toEqual({
        granted: true,
      });
      expect(await grantPlatformAdmin(app, 'new.ops@doctayo.test')).toEqual({
        granted: false,
      });
      expect(
        (await owner.user.findUniqueOrThrow({ where: { id: user.id } }))
          .platformRole,
      ).toBe('platform_admin');
      expect(
        await owner.auditLog.count({
          where: {
            action: 'user.platform_role_granted',
            entityId: user.id,
            actorUserId: null,
          },
        }),
      ).toBe(1);
      await expect(
        grantPlatformAdmin(app, 'nobody@doctayo.test'),
      ).rejects.toThrow(/No user/);
    });
  });
});
