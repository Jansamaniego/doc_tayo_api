import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  PERMISSION_DESCRIPTIONS,
  ROLE_TEMPLATES,
} from '../src/modules/access-control/catalog.js';
import { createTestApp } from './setup/create-test-app.js';
import { setPasswords, TEST_PASSWORD } from './support/auth.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';

/** GET /roles and GET /permissions (plans/03 §6.2, §11.4). */
describe('roles and permissions (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let a: SeededClinic;
  let b: SeededClinic;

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
    a = await seedClinic(owner, 'clinic-a', [
      { email: 'a-owner@example.com', roles: ['owner'] },
      { email: 'a-admin@example.com', roles: ['clinic_admin'] },
      { email: 'a-recep@example.com', roles: ['receptionist'] },
    ]);
    b = await seedClinic(owner, 'clinic-b', [
      { email: 'b-owner@example.com', roles: ['owner'] },
    ]);
    await setPasswords(owner, [
      'a-owner@example.com',
      'a-admin@example.com',
      'a-recep@example.com',
    ]);
  });

  const signIn = async (email: string) =>
    (
      await request(app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email, password: TEST_PASSWORD })
        .expect(200)
    ).body.data.accessToken as string;
  const get = (token: string, path: string) =>
    request(app.getHttpServer())
      .get(`${API}${path}`)
      .set('Authorization', `Bearer ${token}`);

  it('GET /roles: only this clinic’s roles, with their permission keys', async () => {
    const res = await get(await signIn('a-owner@example.com'), '/roles').expect(
      200,
    );
    const ids = res.body.data.map((r: { id: string }) => r.id);
    expect(ids.sort()).toEqual(Object.values(a.roleIds).sort());
    expect(ids).not.toContain(b.roleIds['owner']);
    for (const template of ROLE_TEMPLATES) {
      const role = res.body.data.find(
        (r: { key: string }) => r.key === template.key,
      );
      expect(role).toMatchObject({ name: template.name, isSystem: true });
      expect(role.permissions).toEqual([...template.permissions].sort());
    }
  });

  it('assignable: owner is assignable for an owner caller only', async () => {
    const asOwner = await get(
      await signIn('a-owner@example.com'),
      '/roles',
    ).expect(200);
    const asAdmin = await get(
      await signIn('a-admin@example.com'),
      '/roles',
    ).expect(200);
    const flag = (
      body: { data: { key: string; assignable: boolean }[] },
      key: string,
    ) => body.data.find((r) => r.key === key)!.assignable;
    expect(flag(asOwner.body, 'owner')).toBe(true);
    expect(flag(asAdmin.body, 'owner')).toBe(false);
    expect(flag(asAdmin.body, 'doctor')).toBe(true);
  });

  it('GET /permissions: the code catalog', async () => {
    const res = await get(
      await signIn('a-admin@example.com'),
      '/permissions',
    ).expect(200);
    expect(res.body.data).toEqual(
      Object.entries(PERMISSION_DESCRIPTIONS)
        .map(([key, description]) => ({ key, description }))
        .sort((x, y) => x.key.localeCompare(y.key)),
    );
  });

  it('both need members.read', async () => {
    const token = await signIn('a-recep@example.com');
    await get(token, '/roles').expect(403);
    await get(token, '/permissions').expect(403);
  });
});
