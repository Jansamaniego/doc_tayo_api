import { createHash } from 'node:crypto';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { createSampleSignaturePng } from '../src/dev/sample-signature-png.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import {
  TENANT_APPEND_ONLY_MODELS,
  TENANT_OWNED_MODELS,
} from '../src/prisma/tenant-owned-models.js';
import { createTestApp } from './setup/create-test-app.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import type { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { discoverRoutes, shortRoute } from './support/routes.js';
import { bearer } from './support/test-authenticator.js';
import { TestClock } from './support/test-clock.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
/** Monday 7 December 2026, 09:00 in Manila. */
const NOW = '2026-12-07T01:00:00.000Z';

/** Clinic B's records, created through the API by Clinic B's own staff. */
interface ClinicBRecordIds {
  branchId: string;
  receptionistMembershipId: string;
  invitationId: string;
  patientId: string;
  profileId: string;
  serviceId: string;
  appointmentId: string;
  encounterId: string;
  vitalSignsId: string;
  diagnosisId: string;
  allergyId: string;
  conditionId: string;
  medicationId: string;
  historyEntryId: string;
}

interface IsolationCase {
  /** The path with Clinic B's ids in place of every parameter. */
  path: (bIds: ClinicBRecordIds) => string;
  /** A body that Clinic A's own record would accept, so only the id is foreign. */
  body?: (aBranchId: string) => object;
  query?: (aBranchId: string) => object;
}

const VERSION_ONLY = () => ({ version: 1 });

/**
 * Every tenant route with an id in its path (plans/04-core-clinic-apis.md
 * §12.9). A new route with an id fails this test until it is added here.
 */
const CASES: Record<string, IsolationCase> = {
  'GET branches/:branchId': { path: (bIds) => `branches/${bIds.branchId}` },
  'PATCH branches/:branchId': {
    path: (bIds) => `branches/${bIds.branchId}`,
    body: () => ({ city: 'Davao' }),
  },
  'GET members/:membershipId': {
    path: (bIds) => `members/${bIds.receptionistMembershipId}`,
  },
  'PATCH members/:membershipId': {
    path: (bIds) => `members/${bIds.receptionistMembershipId}`,
    body: () => ({ jobTitle: 'Moved' }),
  },
  'POST members/:membershipId/suspend': {
    path: (bIds) => `members/${bIds.receptionistMembershipId}/suspend`,
  },
  'POST members/:membershipId/reactivate': {
    path: (bIds) => `members/${bIds.receptionistMembershipId}/reactivate`,
  },
  'POST members/:membershipId/remove': {
    path: (bIds) => `members/${bIds.receptionistMembershipId}/remove`,
  },
  'POST invitations/:invitationId/resend': {
    path: (bIds) => `invitations/${bIds.invitationId}/resend`,
  },
  'POST invitations/:invitationId/revoke': {
    path: (bIds) => `invitations/${bIds.invitationId}/revoke`,
  },
  'GET patients/:patientId': { path: (bIds) => `patients/${bIds.patientId}` },
  'PATCH patients/:patientId': {
    path: (bIds) => `patients/${bIds.patientId}`,
    body: () => ({ version: 1, city: 'Davao' }),
  },
  'POST patients/:patientId/archive': {
    path: (bIds) => `patients/${bIds.patientId}/archive`,
    body: () => ({ version: 1, reason: 'Moved away' }),
  },
  'POST patients/:patientId/unarchive': {
    path: (bIds) => `patients/${bIds.patientId}/unarchive`,
    body: VERSION_ONLY,
  },
  'GET patients/:patientId/appointments': {
    path: (bIds) => `patients/${bIds.patientId}/appointments`,
  },
  'GET patients/:patientId/encounters': {
    path: (bIds) => `patients/${bIds.patientId}/encounters`,
  },
  'GET patients/:patientId/clinical-summary': {
    path: (bIds) => `patients/${bIds.patientId}/clinical-summary`,
  },
  'POST patients/:patientId/allergies': {
    path: (bIds) => `patients/${bIds.patientId}/allergies`,
    body: () => ({ substance: 'Sulfa', category: 'medication' }),
  },
  'POST patients/:patientId/allergies/no-known': {
    path: (bIds) => `patients/${bIds.patientId}/allergies/no-known`,
  },
  'POST patients/:patientId/allergies/:entryId/inactivate': {
    path: (bIds) =>
      `patients/${bIds.patientId}/allergies/${bIds.allergyId}/inactivate`,
    body: () => ({ reason: 'Moved', version: 1 }),
  },
  'POST patients/:patientId/allergies/:entryId/entered-in-error': {
    path: (bIds) =>
      `patients/${bIds.patientId}/allergies/${bIds.allergyId}/entered-in-error`,
    body: () => ({ reason: 'Moved', version: 1 }),
  },
  'POST patients/:patientId/conditions': {
    path: (bIds) => `patients/${bIds.patientId}/conditions`,
    body: () => ({ description: 'Moved' }),
  },
  'POST patients/:patientId/conditions/:entryId/resolve': {
    path: (bIds) =>
      `patients/${bIds.patientId}/conditions/${bIds.conditionId}/resolve`,
    body: VERSION_ONLY,
  },
  'POST patients/:patientId/conditions/:entryId/entered-in-error': {
    path: (bIds) =>
      `patients/${bIds.patientId}/conditions/${bIds.conditionId}/entered-in-error`,
    body: () => ({ reason: 'Moved', version: 1 }),
  },
  'POST patients/:patientId/medications': {
    path: (bIds) => `patients/${bIds.patientId}/medications`,
    body: () => ({ genericName: 'Moved' }),
  },
  'POST patients/:patientId/medications/:entryId/stop': {
    path: (bIds) =>
      `patients/${bIds.patientId}/medications/${bIds.medicationId}/stop`,
    body: VERSION_ONLY,
  },
  'POST patients/:patientId/medications/:entryId/entered-in-error': {
    path: (bIds) =>
      `patients/${bIds.patientId}/medications/${bIds.medicationId}/entered-in-error`,
    body: () => ({ reason: 'Moved', version: 1 }),
  },
  'POST patients/:patientId/history-entries': {
    path: (bIds) => `patients/${bIds.patientId}/history-entries`,
    body: () => ({ category: 'social', description: 'Moved' }),
  },
  'POST patients/:patientId/history-entries/:entryId/entered-in-error': {
    path: (bIds) =>
      `patients/${bIds.patientId}/history-entries/${bIds.historyEntryId}/entered-in-error`,
    body: () => ({ reason: 'Moved', version: 1 }),
  },
  'GET practitioners/:profileId': {
    path: (bIds) => `practitioners/${bIds.profileId}`,
  },
  'PATCH practitioners/:profileId': {
    path: (bIds) => `practitioners/${bIds.profileId}`,
    body: () => ({ specialization: 'Pediatrics' }),
  },
  'PUT practitioners/:profileId/schedule': {
    path: (bIds) => `practitioners/${bIds.profileId}/schedule`,
    body: (aBranchId) => ({
      blocks: [
        { branchId: aBranchId, weekday: 2, startsAt: '08:00', endsAt: '12:00' },
      ],
    }),
  },
  'GET practitioners/:profileId/availability': {
    path: (bIds) => `practitioners/${bIds.profileId}/availability`,
    query: (aBranchId) => ({ branchId: aBranchId, date: '2026-12-08' }),
  },
  'GET practitioners/:profileId/prescription-template': {
    path: (bIds) => `practitioners/${bIds.profileId}/prescription-template`,
  },
  'PUT practitioners/:profileId/prescription-template': {
    path: (bIds) => `practitioners/${bIds.profileId}/prescription-template`,
    body: () => ({
      headerLines: ['Moved'],
      footerNote: null,
      showClinicHours: false,
      embedSignature: false,
      paperSize: 'a4',
      version: 1,
    }),
  },
  'GET practitioners/:profileId/prescription-template/preview': {
    path: (bIds) =>
      `practitioners/${bIds.profileId}/prescription-template/preview`,
    query: (aBranchId) => ({ branchId: aBranchId }),
  },
  'GET practitioners/:profileId/signature': {
    path: (bIds) => `practitioners/${bIds.profileId}/signature`,
  },
  'PUT practitioners/:profileId/signature': {
    path: (bIds) => `practitioners/${bIds.profileId}/signature`,
    body: () => ({
      imageBase64: createSampleSignaturePng({
        widthPx: 300,
        heightPx: 100,
      }).toString('base64'),
      currentPassword: 'any password: the profile is checked first',
    }),
  },
  'DELETE practitioners/:profileId/signature': {
    path: (bIds) => `practitioners/${bIds.profileId}/signature`,
  },
  'GET services/:serviceId': { path: (bIds) => `services/${bIds.serviceId}` },
  'PATCH services/:serviceId': {
    path: (bIds) => `services/${bIds.serviceId}`,
    body: () => ({ price: '1.00' }),
  },
  'GET appointments/:appointmentId': {
    path: (bIds) => `appointments/${bIds.appointmentId}`,
  },
  'PATCH appointments/:appointmentId': {
    path: (bIds) => `appointments/${bIds.appointmentId}`,
    body: () => ({ version: 1, reason: 'Moved' }),
  },
  'POST appointments/:appointmentId/check-in': {
    path: (bIds) => `appointments/${bIds.appointmentId}/check-in`,
    body: VERSION_ONLY,
  },
  'POST appointments/:appointmentId/cancel': {
    path: (bIds) => `appointments/${bIds.appointmentId}/cancel`,
    body: () => ({ version: 1, reason: 'Moved' }),
  },
  'POST appointments/:appointmentId/no-show': {
    path: (bIds) => `appointments/${bIds.appointmentId}/no-show`,
    body: VERSION_ONLY,
  },
  'GET encounters/:encounterId': {
    path: (bIds) => `encounters/${bIds.encounterId}`,
  },
  'PATCH encounters/:encounterId': {
    path: (bIds) => `encounters/${bIds.encounterId}`,
    body: () => ({ version: 1, plan: 'Moved' }),
  },
  'POST encounters/:encounterId/vital-signs': {
    path: (bIds) => `encounters/${bIds.encounterId}/vital-signs`,
    body: () => ({ heartRateBpm: 90 }),
  },
  'DELETE encounters/:encounterId/vital-signs/:vitalSignsId': {
    path: (bIds) =>
      `encounters/${bIds.encounterId}/vital-signs/${bIds.vitalSignsId}`,
  },
  'POST encounters/:encounterId/diagnoses': {
    path: (bIds) => `encounters/${bIds.encounterId}/diagnoses`,
    body: () => ({ description: 'Moved' }),
  },
  'PATCH encounters/:encounterId/diagnoses/:diagnosisId': {
    path: (bIds) =>
      `encounters/${bIds.encounterId}/diagnoses/${bIds.diagnosisId}`,
    body: () => ({ description: 'Moved' }),
  },
  'DELETE encounters/:encounterId/diagnoses/:diagnosisId': {
    path: (bIds) =>
      `encounters/${bIds.encounterId}/diagnoses/${bIds.diagnosisId}`,
  },
  'POST encounters/:encounterId/sign': {
    path: (bIds) => `encounters/${bIds.encounterId}/sign`,
    body: VERSION_ONLY,
  },
  'POST encounters/:encounterId/amendments': {
    path: (bIds) => `encounters/${bIds.encounterId}/amendments`,
    body: () => ({ text: 'Moved', reason: 'Moved' }),
  },
  'POST encounters/:encounterId/void': {
    path: (bIds) => `encounters/${bIds.encounterId}/void`,
    body: () => ({ version: 1, reason: 'Moved' }),
  },
  'PUT encounters/:encounterId/prescription': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription`,
    body: () => ({
      items: [{ genericName: 'Ibuprofen', instructions: 'Moved' }],
    }),
  },
  'DELETE encounters/:encounterId/prescription': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription`,
  },
  'GET encounters/:encounterId/prescription/print': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription/print`,
  },
  'GET encounters/:encounterId/prescription/pdf': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription/pdf`,
  },
  'POST encounters/:encounterId/prescription/share-link': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription/share-link`,
  },
  'GET encounters/:encounterId/prescription/share-link': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription/share-link`,
  },
  'DELETE encounters/:encounterId/prescription/share-link': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription/share-link`,
  },
  'POST encounters/:encounterId/prescription/email': {
    path: (bIds) => `encounters/${bIds.encounterId}/prescription/email`,
    body: () => ({ to: 'moved@example.com' }),
  },
};

/** `TenantMembership` -> `tenantMembership`, the Prisma client delegate. */
const toDelegateName = (modelName: string) =>
  modelName.charAt(0).toLowerCase() + modelName.slice(1);

/**
 * Isolation matrix (plans/04-core-clinic-apis.md §12.9, M8), real PostgreSQL:
 * a Clinic A user holding every permission sends each id route a valid request
 * naming Clinic B's record, gets 404 NOT_FOUND, and no Clinic B row changes.
 */
describe('isolation matrix (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  const clock = new TestClock(new Date(NOW));
  let a: SeededClinic;
  let bTenantId: string;
  let bIds: ClinicBRecordIds;
  let aCallerToken: string;

  const http = () => request(app.getHttpServer());

  /** Every row of every tenant table that belongs to `tenantId`. */
  async function readTenantRows(tenantId: string): Promise<string[]> {
    const rowsByModel: string[] = [];
    for (const modelName of [
      ...TENANT_OWNED_MODELS,
      ...TENANT_APPEND_ONLY_MODELS,
    ]) {
      const delegate = (
        owner as unknown as Record<
          string,
          { findMany: (args: object) => Promise<object[]> }
        >
      )[toDelegateName(modelName)]!;
      const modelRows = await delegate.findMany({ where: { tenantId } });
      rowsByModel.push(
        ...modelRows
          .map((modelRow) =>
            JSON.stringify(
              { modelName, ...modelRow },
              (_key, value: unknown) =>
                typeof value === 'bigint' ? value.toString() : value,
            ),
          )
          .sort(),
      );
    }
    return rowsByModel;
  }

  async function createClinicBRecords(b: SeededClinic) {
    const bBossToken = bearer(
      b.members['b-boss@example.com']!.userId,
      b.tenantId,
    );
    const asBBoss = <T>(
      method: 'post' | 'put',
      path: string,
      body: object,
    ): Promise<T> =>
      http()
        [method](`${API}/${path}`)
        .set('Authorization', bBossToken)
        .send(body)
        .then((res) => {
          if (res.status >= 300) {
            throw new Error(
              `Seeding Clinic B: ${method} ${path} -> ${res.status} ${JSON.stringify(res.body)}`,
            );
          }
          return res.body.data as T;
        });
    const bossMembershipId = b.members['b-boss@example.com']!.membershipId;

    const profile = await asBBoss<{ id: string }>('post', 'practitioners', {
      membershipId: bossMembershipId,
      displayName: 'Dr. B',
      prcLicenseNumber: '0123456',
    });
    await asBBoss('put', `practitioners/${profile.id}/schedule`, {
      blocks: [
        {
          branchId: b.branchId,
          weekday: 2,
          startsAt: '09:00',
          endsAt: '17:00',
        },
      ],
    });
    await asBBoss('put', `practitioners/${profile.id}/prescription-template`, {
      headerLines: ['Clinic B'],
      footerNote: null,
      showClinicHours: true,
      embedSignature: true,
      paperSize: 'a5',
      version: 0,
    });
    const signaturePng = createSampleSignaturePng({
      widthPx: 400,
      heightPx: 120,
    });
    await owner.practitionerSignature.create({
      data: {
        tenantId: b.tenantId,
        practitionerProfileId: profile.id,
        image: new Uint8Array(signaturePng),
        contentType: 'image/png',
        byteSize: signaturePng.length,
        widthPx: 400,
        heightPx: 120,
        sha256: createHash('sha256').update(signaturePng).digest('hex'),
        uploadedByMembershipId: bossMembershipId,
      },
    });
    const service = await asBBoss<{ id: string }>('post', 'services', {
      name: 'Clinic B consultation',
      defaultDurationMinutes: 30,
      price: '500.00',
    });
    const patient = await asBBoss<{ id: string }>('post', 'patients', {
      firstName: 'Bianca',
      lastName: 'Bautista',
    });
    const appointment = await asBBoss<{ id: string }>('post', 'appointments', {
      kind: 'scheduled',
      branchId: b.branchId,
      patientId: patient.id,
      practitionerMembershipId: bossMembershipId,
      serviceId: service.id,
      startsAt: '2026-12-08T02:00:00.000Z',
      endsAt: '2026-12-08T02:30:00.000Z',
    });
    const encounter = await asBBoss<{ id: string }>('post', 'encounters', {
      patientId: patient.id,
      branchId: b.branchId,
      practitionerMembershipId: bossMembershipId,
    });
    const withVitalSigns = await asBBoss<{ vitalSigns: { id: string }[] }>(
      'post',
      `encounters/${encounter.id}/vital-signs`,
      { heartRateBpm: 80 },
    );
    const withDiagnosis = await asBBoss<{ diagnoses: { id: string }[] }>(
      'post',
      `encounters/${encounter.id}/diagnoses`,
      { description: 'Clinic B diagnosis' },
    );
    await asBBoss('put', `encounters/${encounter.id}/prescription`, {
      items: [{ genericName: 'Paracetamol', instructions: 'As needed' }],
    });
    const allergy = await asBBoss<{ id: string }>(
      'post',
      `patients/${patient.id}/allergies`,
      { substance: 'Penicillin', category: 'medication' },
    );
    const condition = await asBBoss<{ id: string }>(
      'post',
      `patients/${patient.id}/conditions`,
      { description: 'Asthma' },
    );
    const medication = await asBBoss<{ id: string }>(
      'post',
      `patients/${patient.id}/medications`,
      { genericName: 'Salbutamol' },
    );
    const historyEntry = await asBBoss<{ id: string }>(
      'post',
      `patients/${patient.id}/history-entries`,
      { category: 'surgery', description: 'Appendectomy' },
    );
    const invitation = await asBBoss<{ id: string }>('post', 'invitations', {
      email: 'b-invitee@example.com',
      roleId: b.roleIds['receptionist'],
    });
    return {
      branchId: b.branchId,
      receptionistMembershipId: b.members['b-recep@example.com']!.membershipId,
      invitationId: invitation.id,
      patientId: patient.id,
      profileId: profile.id,
      serviceId: service.id,
      appointmentId: appointment.id,
      encounterId: encounter.id,
      vitalSignsId: withVitalSigns.vitalSigns[0]!.id,
      diagnosisId: withDiagnosis.diagnoses[0]!.id,
      allergyId: allergy.id,
      conditionId: condition.id,
      medicationId: medication.id,
      historyEntryId: historyEntry.id,
    };
  }

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({ clock });
    await resetTenancyData(owner);
    // Owner and doctor together hold every tenant permission (catalog §5).
    a = await seedClinic(owner, 'clinic-a', [
      { email: 'a-boss@example.com', roles: ['owner', 'doctor'] },
    ]);
    await owner.practitionerProfile.create({
      data: {
        tenantId: a.tenantId,
        membershipId: a.members['a-boss@example.com']!.membershipId,
        displayName: 'Dr. A',
      },
    });
    const b = await seedClinic(owner, 'clinic-b', [
      { email: 'b-boss@example.com', roles: ['owner', 'doctor'] },
      { email: 'b-recep@example.com', roles: ['receptionist'] },
    ]);
    bTenantId = b.tenantId;
    bIds = await createClinicBRecords(b);
    aCallerToken = bearer(a.members['a-boss@example.com']!.userId, a.tenantId);
  });
  beforeEach(() => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });

  it('lists exactly the tenant routes that take an id in the path', () => {
    const idRoutes = discoverRoutes(app)
      .filter(
        (route) =>
          !route.isPublic && !route.tenantNotRequired && !route.platformAdmin,
      )
      .map((route) => shortRoute(route.route))
      .filter((route) => route.includes('/:'))
      .sort();
    expect(idRoutes).toEqual(Object.keys(CASES).sort());
  });

  it.each(Object.entries(CASES))(
    "%s with Clinic B's id: 404 and Clinic B unchanged",
    async (route, isolationCase) => {
      const clinicBRowsBefore = await readTenantRows(bTenantId);
      const [method] = route.split(' ') as [string];
      const verb = method.toLowerCase() as
        'get' | 'post' | 'patch' | 'put' | 'delete';
      const res = await http()
        [verb](`${API}/${isolationCase.path(bIds)}`)
        .query(isolationCase.query?.(a.branchId) ?? {})
        .set('Authorization', aCallerToken)
        .send(isolationCase.body?.(a.branchId) ?? {});

      expect({ status: res.status, body: res.body }).toMatchObject({
        status: 404,
        body: { error: { code: 'NOT_FOUND' } },
      });
      expect(await readTenantRows(bTenantId)).toEqual(clinicBRowsBefore);
      const clinicBIds = Object.values(bIds);
      expect(
        await owner.auditLog.count({
          where: { tenantId: a.tenantId, entityId: { in: clinicBIds } },
        }),
      ).toBe(0);
    },
  );
});
