import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { ROLE_TEMPLATES } from '../src/modules/access-control/catalog.js';
import { createTestApp } from './setup/create-test-app.js';
import { setPasswords, TEST_PASSWORD } from './support/auth.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { discoverRoutes, shortRoute } from './support/routes.js';
import { seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';

/**
 * Every tenant-scoped route and the permissions it requires. A new tenant
 * route fails this test until it is added here (a conscious decision), and
 * each entry is then checked against all five default roles below.
 */
const EXPECTED: Record<string, string[]> = {
  'GET tenant': ['tenant.read'],
  'PATCH tenant': ['tenant.settings.manage'],
  'GET branches': ['branches.read'],
  'POST branches': ['branches.manage'],
  'GET branches/:branchId': ['branches.read'],
  'PATCH branches/:branchId': ['branches.manage'],
  'GET members': ['members.read'],
  'GET members/:membershipId': ['members.read'],
  'PATCH members/:membershipId': ['members.manage'],
  'POST members/:membershipId/suspend': ['members.manage'],
  'POST members/:membershipId/reactivate': ['members.manage'],
  'POST members/:membershipId/remove': ['members.manage'],
  'GET invitations': ['members.read'],
  'POST invitations': ['members.invite'],
  'POST invitations/:invitationId/resend': ['members.invite'],
  'POST invitations/:invitationId/revoke': ['members.invite'],
  'GET roles': ['members.read'],
  'GET permissions': ['members.read'],
  'GET patients': ['patients.read'],
  'GET patients/possible-duplicates': ['patients.read'],
  'POST patients': ['patients.manage'],
  'GET patients/:patientId': ['patients.read'],
  'PATCH patients/:patientId': ['patients.manage'],
  'POST patients/:patientId/archive': ['patients.manage'],
  'POST patients/:patientId/unarchive': ['patients.manage'],
  'GET patients/:patientId/clinical-summary': ['encounters.read'],
  'POST patients/:patientId/allergies': ['encounters.intake'],
  'POST patients/:patientId/allergies/no-known': ['encounters.intake'],
  'POST patients/:patientId/allergies/:entryId/inactivate': [
    'encounters.document',
  ],
  'POST patients/:patientId/allergies/:entryId/entered-in-error': [
    'encounters.document',
  ],
  'POST patients/:patientId/conditions': ['encounters.document'],
  'POST patients/:patientId/conditions/:entryId/resolve': [
    'encounters.document',
  ],
  'POST patients/:patientId/conditions/:entryId/entered-in-error': [
    'encounters.document',
  ],
  'POST patients/:patientId/medications': ['encounters.intake'],
  'POST patients/:patientId/medications/:entryId/stop': ['encounters.document'],
  'POST patients/:patientId/medications/:entryId/entered-in-error': [
    'encounters.document',
  ],
  'POST patients/:patientId/history-entries': ['encounters.intake'],
  'POST patients/:patientId/history-entries/:entryId/entered-in-error': [
    'encounters.document',
  ],
  'GET directory': ['directory.read'],
  'POST practitioners': ['practitioners.manage'],
  'GET practitioners/:profileId': ['directory.read'],
  'PATCH practitioners/:profileId': ['practitioners.manage'],
  'PUT practitioners/:profileId/schedule': ['practitioners.manage'],
  'GET practitioners/:profileId/availability': ['directory.read'],
  // The service also requires the caller's own profile (with encounters.sign) or practitioners.manage (plans/04-prescriptions §5.2).
  'GET practitioners/:profileId/prescription-template': ['directory.read'],
  'PUT practitioners/:profileId/prescription-template': ['directory.read'],
  'GET practitioners/:profileId/prescription-template/preview': [
    'directory.read',
  ],
  // The service also requires the caller's own profile (plans/04-prescriptions §5.1).
  'GET practitioners/:profileId/signature': ['encounters.sign'],
  'PUT practitioners/:profileId/signature': ['encounters.sign'],
  // The service also requires the caller's own profile (with encounters.sign) or practitioners.manage.
  'DELETE practitioners/:profileId/signature': ['directory.read'],
  'GET icd10-codes': ['reference.read'],
  'GET services': ['services.read'],
  'POST services': ['services.manage'],
  'GET services/:serviceId': ['services.read'],
  'PATCH services/:serviceId': ['services.manage'],
  'GET appointments': ['appointments.read'],
  'POST appointments': ['appointments.manage'],
  'GET appointments/:appointmentId': ['appointments.read'],
  'PATCH appointments/:appointmentId': ['appointments.manage'],
  'POST appointments/:appointmentId/check-in': ['appointments.manage'],
  'POST appointments/:appointmentId/cancel': ['appointments.manage'],
  'POST appointments/:appointmentId/no-show': ['appointments.manage'],
  'GET patients/:patientId/appointments': ['appointments.read'],
  'GET encounters': ['encounters.read'],
  'POST encounters': ['encounters.intake'],
  'GET encounters/:encounterId': ['encounters.read'],
  'PATCH encounters/:encounterId': ['encounters.intake'],
  'POST encounters/:encounterId/vital-signs': ['encounters.intake'],
  'DELETE encounters/:encounterId/vital-signs/:vitalSignsId': [
    'encounters.intake',
  ],
  'POST encounters/:encounterId/diagnoses': ['encounters.document'],
  'PATCH encounters/:encounterId/diagnoses/:diagnosisId': [
    'encounters.document',
  ],
  'DELETE encounters/:encounterId/diagnoses/:diagnosisId': [
    'encounters.document',
  ],
  'POST encounters/:encounterId/sign': ['encounters.sign'],
  'POST encounters/:encounterId/amendments': ['encounters.sign'],
  'POST encounters/:encounterId/void': ['encounters.sign'],
  'PUT encounters/:encounterId/prescription': ['encounters.document'],
  'DELETE encounters/:encounterId/prescription': ['encounters.document'],
  'GET encounters/:encounterId/prescription/print': ['encounters.read'],
  'GET encounters/:encounterId/prescription/pdf': ['encounters.read'],
  'POST encounters/:encounterId/prescription/email': ['encounters.read'],
  'POST encounters/:encounterId/prescription/share-link': ['encounters.read'],
  'GET encounters/:encounterId/prescription/share-link': ['encounters.read'],
  'DELETE encounters/:encounterId/prescription/share-link': ['encounters.read'],
  'GET patients/:patientId/encounters': ['encounters.read'],
};

/**
 * Role x endpoint matrix (master plan §11.4, plans/03 §11.7), real sign-in.
 * Requests use an unknown id and an empty body, so an allowed role gets past
 * the permission check (200, 400 or 404) and changes nothing; a role without
 * the permission gets 403 FORBIDDEN.
 */
describe('authorization matrix (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  const tokens: Record<string, string> = {};

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({ productionAuthenticator: true });
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    await resetTenancyData(owner);
    await seedClinic(
      owner,
      'clinic-a',
      ROLE_TEMPLATES.map((role) => ({
        email: `${role.key}@example.com`,
        roles: [role.key],
      })),
    );
    await setPasswords(
      owner,
      ROLE_TEMPLATES.map((role) => `${role.key}@example.com`),
    );
    for (const role of ROLE_TEMPLATES) {
      const res = await request(app.getHttpServer())
        .post(`${API}/auth/login`)
        .send({ email: `${role.key}@example.com`, password: TEST_PASSWORD })
        .expect(200);
      tokens[role.key] = res.body.data.accessToken as string;
    }
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });

  it('the tenant-scoped routes and their permissions are exactly the documented ones', () => {
    const actual = Object.fromEntries(
      discoverRoutes(app)
        .filter((r) => !r.isPublic && !r.tenantNotRequired && !r.platformAdmin)
        .map((r) => [shortRoute(r.route), [...r.permissions].sort()]),
    );
    expect(actual).toEqual(EXPECTED);
  });

  const cases = Object.entries(EXPECTED).flatMap(([route, required]) =>
    ROLE_TEMPLATES.map((role) => ({
      route,
      role: role.key,
      allowed: required.every((p) =>
        (role.permissions as readonly string[]).includes(p),
      ),
    })),
  );

  it.each(cases)(
    '$role on $route: allowed=$allowed',
    async ({ route, role, allowed }) => {
      const [method, path] = route.split(' ') as [string, string];
      const url = `${API}/${path.replace(/:[A-Za-z]+/g, MISSING)}`;
      const verb = method.toLowerCase() as
        'get' | 'post' | 'patch' | 'put' | 'delete';
      const res = await request(app.getHttpServer())
        [verb](url)
        .set('Authorization', `Bearer ${tokens[role]}`)
        .send({});
      const forbidden =
        res.status === 403 && res.body.error?.code === 'FORBIDDEN';
      expect({ status: res.status, forbidden }).toMatchObject({
        forbidden: !allowed,
      });
      if (allowed) expect([200, 400, 404]).toContain(res.status);
    },
  );
});
