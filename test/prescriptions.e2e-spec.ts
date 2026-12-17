import type { ConfigType } from '@nestjs/config';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import { createHash } from 'node:crypto';
import { prescriptionSharingConfig } from '../src/config/configuration.js';
import { createSampleSignaturePng } from '../src/dev/sample-signature-png.js';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createShareLinkToken } from '../src/modules/encounters/prescriptions/sharing/share-link-token.js';
import { captureOutput } from './setup/capture-output.js';
import { createTestApp } from './setup/create-test-app.js';
import { setPasswords, TEST_PASSWORD } from './support/auth.js';
import { createOwnerClient, resetTenancyData } from './support/db.js';
import { deliverMail, mailbox } from './support/mail.js';
import { readPdf } from './support/pdf-reader.js';
import type { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { bearer } from './support/test-authenticator.js';
import { TestClock } from './support/test-clock.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
const MISSING = '00000000-0000-4000-8000-000000000000';
/** Monday 7 December 2026, 09:00 in Manila. */
const NOW = '2026-12-07T01:00:00.000Z';

interface Clinic extends SeededClinic {
  patientId: string;
}

interface PrescriptionBody {
  id: string;
  notes: string | null;
  prescriptionNumber: string | null;
  issuedAt: string | null;
  items: Record<string, unknown>[];
}

interface EncounterBody {
  id: string;
  version: number;
  status: string;
  finalizedAt: string | null;
  prescription: PrescriptionBody | null;
}

const AMOXICILLIN = {
  genericName: 'Amoxicillin',
  brandName: 'Amoxil',
  strength: '500 mg',
  dosageForm: 'capsule',
  quantity: '#21',
  instructions: 'One capsule three times a day',
  duration: '7 days',
};
const PARACETAMOL = {
  genericName: 'Paracetamol',
  instructions: 'One tablet every 4 hours as needed for fever',
};
/** The signature the fixtures store for every licensed doctor but `a-unsigned`. */
const FIXTURE_SIGNATURE_PNG = createSampleSignaturePng({
  widthPx: 400,
  heightPx: 120,
});
const FIXTURE_SIGNATURE = {
  imageDataUrl: `data:image/png;base64,${FIXTURE_SIGNATURE_PNG.toString('base64')}`,
  widthPx: 400,
  heightPx: 120,
};

/** Prescriptions in a consultation, sub-phase 5.5a (plans/04-prescriptions.md §3a, §12), real PostgreSQL. */
describe('prescriptions (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  const clock = new TestClock(new Date(NOW));
  let a: Clinic;
  let b: Clinic;

  beforeAll(async () => {
    owner = createOwnerClient();
    app = await createTestApp({
      clock,
      env: { LOG_LEVEL: 'log', LOG_FORMAT: 'json' },
    });
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
  });

  async function seedPrescriptionClinic(
    slug: string,
    members: Parameters<typeof seedClinic>[2],
    practitioners: {
      email: string;
      prcLicenseNumber: string | null;
      ptrNumber?: string | null;
      hasSignature?: boolean;
    }[],
  ): Promise<Clinic> {
    const clinic = await seedClinic(owner, slug, members);
    await owner.tenant.update({
      where: { id: clinic.tenantId },
      data: {
        name: `${slug} Clinic`,
        contactPhone: '+639171234567',
        contactEmail: `${slug}@clinic.test`,
      },
    });
    await owner.branch.update({
      where: { id: clinic.branchId },
      data: {
        addressLine: '12 Rizal St.',
        city: 'Quezon City',
        province: 'Metro Manila',
      },
    });
    for (const {
      email,
      prcLicenseNumber,
      ptrNumber = null,
      hasSignature = prcLicenseNumber !== null,
    } of practitioners) {
      const membershipId = clinic.members[email]!.membershipId;
      const profile = await owner.practitionerProfile.create({
        data: {
          tenantId: clinic.tenantId,
          membershipId,
          displayName: `Dr. ${email}`,
          specialization: 'Family Medicine',
          prcLicenseNumber,
          ptrNumber,
        },
      });
      if (hasSignature) {
        await owner.practitionerSignature.create({
          data: {
            tenantId: clinic.tenantId,
            practitionerProfileId: profile.id,
            image: new Uint8Array(FIXTURE_SIGNATURE_PNG),
            contentType: 'image/png',
            byteSize: FIXTURE_SIGNATURE_PNG.length,
            widthPx: 400,
            heightPx: 120,
            sha256: createHash('sha256')
              .update(FIXTURE_SIGNATURE_PNG)
              .digest('hex'),
            uploadedByMembershipId: membershipId,
          },
        });
      }
    }
    const { membershipId } = Object.values(clinic.members)[0]!;
    const patientId = (
      await owner.patient.create({
        data: {
          tenantId: clinic.tenantId,
          patientNumber: 'P-000001',
          firstName: 'Juana',
          middleName: 'Santos',
          lastName: 'PatientMarker',
          sex: 'female',
          birthDate: new Date('1990-05-17T00:00:00Z'),
          addressLine: '5 Mabini St.',
          city: 'Pasig',
          createdByMembershipId: membershipId,
          updatedByMembershipId: membershipId,
        },
      })
    ).id;
    return { ...clinic, patientId };
  }

  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    clock.setTime(NOW);
    await resetTenancyData(owner);
    a = await seedPrescriptionClinic(
      'clinic-a',
      [
        { email: 'a-owner@example.com', roles: ['owner'] },
        { email: 'a-admin@example.com', roles: ['clinic_admin'] },
        { email: 'a-doctor@example.com', roles: ['doctor'] },
        { email: 'a-doctor2@example.com', roles: ['doctor'] },
        { email: 'a-unlicensed@example.com', roles: ['doctor'] },
        { email: 'a-unsigned@example.com', roles: ['doctor'] },
        { email: 'a-nurse@example.com', roles: ['nurse'] },
        { email: 'a-recep@example.com', roles: ['receptionist'] },
      ],
      [
        {
          email: 'a-doctor@example.com',
          prcLicenseNumber: '0123456',
          ptrNumber: 'PTR-2026-77',
        },
        { email: 'a-doctor2@example.com', prcLicenseNumber: '0654321' },
        { email: 'a-unlicensed@example.com', prcLicenseNumber: null },
        {
          email: 'a-unsigned@example.com',
          prcLicenseNumber: '0777777',
          hasSignature: false,
        },
      ],
    );
    b = await seedPrescriptionClinic(
      'clinic-b',
      [
        { email: 'b-owner@example.com', roles: ['owner'] },
        { email: 'b-doctor@example.com', roles: ['doctor'] },
      ],
      [{ email: 'b-doctor@example.com', prcLicenseNumber: '0999999' }],
    );
  });

  const http = () => request(app.getHttpServer());
  const as = (clinic: SeededClinic, email: string) =>
    bearer(clinic.members[email]!.userId, clinic.tenantId);
  const asDoctor = () => as(a, 'a-doctor@example.com');
  const asNurse = () => as(a, 'a-nurse@example.com');
  const asDoctorB = () => as(b, 'b-doctor@example.com');
  const member = (email: string, clinic: Clinic = a) =>
    clinic.members[email]!.membershipId;

  const send = (
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    body: object | undefined,
    token: string,
  ) => {
    const pending = http()[method](`${API}${path}`).set('Authorization', token);
    return body === undefined ? pending : pending.send(body);
  };
  /** A draft with an assessment, ready to sign, for `doctorEmail`. */
  const draftFor = async ({
    clinic = a,
    doctorEmail = 'a-doctor@example.com',
    token = asDoctor(),
  }: { clinic?: Clinic; doctorEmail?: string; token?: string } = {}) => {
    const started = (
      await send(
        'post',
        '/encounters',
        {
          patientId: clinic.patientId,
          branchId: clinic.branchId,
          practitionerMembershipId: member(doctorEmail, clinic),
        },
        token,
      ).expect(201)
    ).body.data as EncounterBody;
    return (
      await send(
        'patch',
        `/encounters/${started.id}`,
        { version: started.version, assessment: 'Bacterial pharyngitis' },
        token,
      ).expect(200)
    ).body.data as EncounterBody;
  };
  const putPrescription = (id: string, body: object, token = asDoctor()) =>
    send('put', `/encounters/${id}/prescription`, body, token);
  const removePrescription = (id: string, token = asDoctor()) =>
    send('delete', `/encounters/${id}/prescription`, undefined, token);
  const sign = (id: string, version: number, token = asDoctor()) =>
    send('post', `/encounters/${id}/sign`, { version }, token);
  const getEncounter = (id: string, token = asDoctor()) =>
    send('get', `/encounters/${id}`, undefined, token);
  const prescribed = async (
    encounterId: string,
    body: object = { items: [AMOXICILLIN, PARACETAMOL] },
    token = asDoctor(),
  ) =>
    (await putPrescription(encounterId, body, token).expect(200)).body
      .data as EncounterBody;

  const expectError = (
    res: { status: number; body: { error?: { code: string } } },
    status: number,
    code: string,
  ) => {
    expect({ status: res.status, code: res.body.error?.code }).toEqual({
      status,
      code,
    });
  };
  const fieldCodes = (body: {
    error: { details?: { field: string; code: string }[] };
  }) => {
    const codes: Record<string, string[]> = {};
    for (const detail of body.error.details ?? [])
      (codes[detail.field] ??= []).push(detail.code);
    return codes;
  };
  const storedPrescription = (encounterId: string) =>
    owner.prescription.findFirst({
      where: { encounterId },
      include: { items: { orderBy: { position: 'asc' } } },
    });
  const auditRows = (action: string) =>
    owner.auditLog.findMany({
      where: { action },
      orderBy: { occurredAt: 'asc' },
    });
  const profileIdOf = async (email: string, clinic: Clinic = a) =>
    (
      await owner.practitionerProfile.findFirstOrThrow({
        where: { membershipId: member(email, clinic) },
      })
    ).id;
  const getTemplate = (profileId: string, token = asDoctor()) =>
    send(
      'get',
      `/practitioners/${profileId}/prescription-template`,
      undefined,
      token,
    );
  const putTemplate = (profileId: string, body: object, token = asDoctor()) =>
    send(
      'put',
      `/practitioners/${profileId}/prescription-template`,
      body,
      token,
    );
  const previewTemplate = (
    profileId: string,
    branchId: string | undefined,
    token = asDoctor(),
  ) => {
    const pending = http()
      .get(`${API}/practitioners/${profileId}/prescription-template/preview`)
      .set('Authorization', token);
    return branchId === undefined ? pending : pending.query({ branchId });
  };
  const printPrescription = (id: string, token = asDoctor()) =>
    send('get', `/encounters/${id}/prescription/print`, undefined, token);
  /** Reads a PDF answer's bytes into `body` as a Buffer (a JSON error stays JSON). */
  const readBinaryBody = (pending: request.Test) =>
    pending.buffer(true).parse((res, done) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        const bytes = Buffer.concat(chunks);
        const isJson = String(res.headers['content-type']).includes('json');
        done(null, isJson ? JSON.parse(bytes.toString('utf8')) : bytes);
      });
    });
  /** The PDF route; a PDF answer's bytes are in `body` as a Buffer. */
  const downloadPrescriptionPdf = (id: string, token = asDoctor()) =>
    readBinaryBody(
      http()
        .get(`${API}/encounters/${id}/prescription/pdf`)
        .set('Authorization', token),
    );
  const TEMPLATE = {
    headerLines: ['Diplomate, Philippine Academy of Family Physicians'],
    footerNote: 'Please bring this prescription on your next visit.',
    showClinicHours: true,
    embedSignature: true,
    paperSize: 'a5',
  };
  /** Monday to Friday 9:00-12:00 at the main branch, and Saturday morning at another one. */
  const giveDoctorASchedule = async () => {
    const profileId = await profileIdOf('a-doctor@example.com');
    const annexId = (
      await owner.branch.create({
        data: { tenantId: a.tenantId, name: 'Annex' },
      })
    ).id;
    await owner.practitionerSchedule.createMany({
      data: [
        ...[1, 2, 3, 4, 5].map((weekday) => ({
          tenantId: a.tenantId,
          practitionerProfileId: profileId,
          branchId: a.branchId,
          weekday,
          startMinute: 540,
          endMinute: 720,
        })),
        {
          tenantId: a.tenantId,
          practitionerProfileId: profileId,
          branchId: annexId,
          weekday: 6,
          startMinute: 540,
          endMinute: 720,
        },
      ],
    });
    return profileId;
  };

  describe('writing a prescription', () => {
    it('saves the items in order on a draft and answers with the whole consultation', async () => {
      const draft = await draftFor();
      expect(draft.prescription).toBeNull();
      const saved = await prescribed(draft.id, {
        items: [AMOXICILLIN, PARACETAMOL],
        notes: 'Return after 7 days',
      });
      expect(saved.version).toBe(draft.version + 1);
      expect(saved.prescription).toEqual({
        id: expect.any(String),
        notes: 'Return after 7 days',
        prescriptionNumber: null,
        issuedAt: null,
        items: [
          { position: 1, ...AMOXICILLIN },
          {
            position: 2,
            ...PARACETAMOL,
            brandName: null,
            strength: null,
            dosageForm: null,
            quantity: null,
            duration: null,
          },
        ],
      });
      expect((await getEncounter(draft.id).expect(200)).body.data).toEqual(
        saved,
      );
    });

    it('replaces the whole list and the notes on every save', async () => {
      const draft = await draftFor();
      const first = await prescribed(draft.id, {
        items: [AMOXICILLIN, PARACETAMOL],
        notes: 'Old note',
      });
      const second = await prescribed(draft.id, { items: [PARACETAMOL] });
      expect(second.version).toBe(first.version + 1);
      expect(second.prescription).toMatchObject({
        id: first.prescription!.id,
        notes: null,
        items: [{ position: 1, genericName: 'Paracetamol' }],
      });
      expect((await storedPrescription(draft.id))?.items).toHaveLength(1);
    });

    it('trims short fields and stores blank optional ones as null', async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id, {
        items: [
          {
            genericName: '  Cetirizine ',
            brandName: '   ',
            strength: ' 10 mg',
            instructions: ' Once a day at bedtime ',
          },
        ],
        notes: '   ',
      });
      expect(saved.prescription).toMatchObject({
        notes: null,
        items: [
          {
            genericName: 'Cetirizine',
            brandName: null,
            strength: '10 mg',
            instructions: 'Once a day at bedtime',
          },
        ],
      });
    });

    it('removes the prescription of a draft', async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      const removed = (await removePrescription(draft.id).expect(200)).body
        .data as EncounterBody;
      expect(removed.prescription).toBeNull();
      expect(removed.version).toBe(saved.version + 1);
      expect(await storedPrescription(draft.id)).toBeNull();
      expect(await owner.prescriptionItem.count()).toBe(0);
      expectError(await removePrescription(draft.id), 404, 'NOT_FOUND');
    });

    it('validates the list and every item, and stores nothing on a refusal', async () => {
      const draft = await draftFor();
      const cases: [object, Record<string, string[]>][] = [
        [{ items: [] }, { items: ['OUT_OF_RANGE'] }],
        [
          { items: Array.from({ length: 31 }, () => PARACETAMOL) },
          { items: ['OUT_OF_RANGE'] },
        ],
        [{}, { items: expect.arrayContaining(['INVALID_TYPE']) as never }],
        [
          { items: [{ instructions: 'Once a day' }] },
          { 'items[0].genericName': expect.any(Array) as never },
        ],
        [
          { items: [PARACETAMOL, { ...AMOXICILLIN, instructions: '   ' }] },
          { 'items[1].instructions': ['REQUIRED'] },
        ],
        [
          { items: [{ ...PARACETAMOL, genericName: 'x'.repeat(201) }] },
          { 'items[0].genericName': ['TOO_LONG'] },
        ],
        [
          { items: [{ ...PARACETAMOL, instructions: 'x'.repeat(501) }] },
          { 'items[0].instructions': ['TOO_LONG'] },
        ],
        [
          { items: [PARACETAMOL], notes: 'x'.repeat(1_001) },
          { notes: ['TOO_LONG'] },
        ],
        [
          { items: [{ ...PARACETAMOL, position: 4 }] },
          { 'items[0].position': ['UNKNOWN_FIELD'] },
        ],
        [
          { items: [PARACETAMOL], prescriptionNumber: 'RX-1' },
          { prescriptionNumber: ['UNKNOWN_FIELD'] },
        ],
      ];
      for (const [body, expected] of cases) {
        const res = await putPrescription(draft.id, body).expect(400);
        expect(fieldCodes(res.body), JSON.stringify(body).slice(0, 80)).toEqual(
          expected,
        );
      }
      expect(await owner.prescription.count()).toBe(0);
    });

    it('is for doctors only', async () => {
      const draft = await draftFor();
      for (const email of [
        'a-nurse@example.com',
        'a-recep@example.com',
        'a-admin@example.com',
        'a-owner@example.com',
      ]) {
        expectError(
          await putPrescription(
            draft.id,
            { items: [PARACETAMOL] },
            as(a, email),
          ),
          403,
          'FORBIDDEN',
        );
        expectError(
          await removePrescription(draft.id, as(a, email)),
          403,
          'FORBIDDEN',
        );
      }
      expect(await owner.prescription.count()).toBe(0);
    });

    it('answers 404 for an unknown consultation', async () => {
      expectError(
        await putPrescription(MISSING, { items: [PARACETAMOL] }),
        404,
        'NOT_FOUND',
      );
      expectError(await removePrescription(MISSING), 404, 'NOT_FOUND');
    });

    it('the nurse reads the prescription with the consultation', async () => {
      const draft = await draftFor();
      await prescribed(draft.id);
      const read = (await getEncounter(draft.id, asNurse()).expect(200)).body
        .data as EncounterBody;
      expect(read.prescription?.items).toHaveLength(2);
    });
  });

  describe('issuing at signing', () => {
    it('numbers the prescription and keeps a snapshot of who, where and for whom', async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id, {
        items: [AMOXICILLIN],
        notes: 'Return after 7 days',
      });
      const signed = (await sign(draft.id, saved.version).expect(200)).body
        .data as EncounterBody;
      expect(signed.status).toBe('finalized');
      expect(signed.prescription).toMatchObject({
        prescriptionNumber: 'RX-000001',
        issuedAt: NOW,
        notes: 'Return after 7 days',
      });
      expect(signed.finalizedAt).toBe(NOW);
      expect(await storedPrescription(draft.id)).toMatchObject({
        prescriptionNumber: 'RX-000001',
        issuedAt: new Date(NOW),
        prescriberName: 'Dr. a-doctor@example.com',
        prescriberSpecialization: 'Family Medicine',
        prescriberPrcLicenseNumber: '0123456',
        prescriberPtrNumber: 'PTR-2026-77',
        clinicName: 'clinic-a Clinic',
        branchName: 'Main',
        branchAddress: '12 Rizal St., Quezon City, Metro Manila',
        clinicContactPhone: '+639171234567',
        clinicContactEmail: 'clinic-a@clinic.test',
        patientFullName: 'Juana Santos PatientMarker',
        patientSex: 'female',
        patientBirthDate: new Date('1990-05-17T00:00:00Z'),
        patientAgeYears: 36,
        patientAddress: '5 Mabini St., Pasig',
      });
      expect(await auditRows('encounter.prescription_issued')).toEqual([
        expect.objectContaining({
          entityType: 'encounter',
          entityId: draft.id,
          actorMembershipId: member('a-doctor@example.com'),
          changedFields: ['prescriptionNumber'],
        }),
      ]);
    });

    it('numbers consecutively per clinic, independently in each clinic', async () => {
      const issue = async (clinic: Clinic, doctorEmail: string) => {
        const token = as(clinic, doctorEmail);
        const draft = await draftFor({ clinic, doctorEmail, token });
        const saved = await prescribed(
          draft.id,
          { items: [PARACETAMOL] },
          token,
        );
        return (
          (await sign(draft.id, saved.version, token).expect(200)).body
            .data as EncounterBody
        ).prescription!.prescriptionNumber;
      };
      expect(await issue(a, 'a-doctor@example.com')).toBe('RX-000001');
      expect(await issue(b, 'b-doctor@example.com')).toBe('RX-000001');
      expect(await issue(a, 'a-doctor2@example.com')).toBe('RX-000002');
    });

    it('a consultation without a prescription signs as before and takes no number', async () => {
      const draft = await draftFor();
      const signed = (await sign(draft.id, draft.version).expect(200)).body
        .data as EncounterBody;
      expect(signed.prescription).toBeNull();
      expect(await auditRows('encounter.prescription_issued')).toHaveLength(0);
    });

    it('refuses to sign a prescription without the doctor’s PRC licence number, and takes no number', async () => {
      const token = as(a, 'a-unlicensed@example.com');
      const draft = await draftFor({
        doctorEmail: 'a-unlicensed@example.com',
        token,
      });
      const saved = await prescribed(draft.id, { items: [PARACETAMOL] }, token);
      const refused = await sign(draft.id, saved.version, token);
      expectError(refused, 422, 'PRESCRIBER_DETAILS_MISSING');
      expect(fieldCodes(refused.body)).toEqual({
        prcLicenseNumber: ['REQUIRED'],
      });
      expect(
        (await getEncounter(draft.id, token).expect(200)).body.data,
      ).toMatchObject({ status: 'draft', version: saved.version });
      expect(await storedPrescription(draft.id)).toMatchObject({
        prescriptionNumber: null,
        issuedAt: null,
        prescriberName: null,
      });

      // Without the prescription the same doctor signs; the number is still free.
      await removePrescription(draft.id, token).expect(200);
      const other = await draftFor();
      const otherSaved = await prescribed(other.id);
      expect(
        (
          (await sign(other.id, otherSaved.version).expect(200)).body
            .data as EncounterBody
        ).prescription!.prescriptionNumber,
      ).toBe('RX-000001');
    });

    it('nothing about an issued prescription changes afterwards, whatever else changes', async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      const signed = (await sign(draft.id, saved.version).expect(200)).body
        .data as EncounterBody;
      const issuedRow = await storedPrescription(draft.id);

      expectError(
        await putPrescription(draft.id, { items: [PARACETAMOL] }),
        409,
        'RECORD_FINALIZED',
      );
      expectError(await removePrescription(draft.id), 409, 'RECORD_FINALIZED');

      await owner.practitionerProfile.updateMany({
        where: { membershipId: member('a-doctor@example.com') },
        data: {
          displayName: 'Renamed',
          prcLicenseNumber: '7777777',
          specialization: null,
        },
      });
      await owner.branch.update({
        where: { id: a.branchId },
        data: { addressLine: 'Moved', name: 'Renamed branch' },
      });
      await owner.tenant.update({
        where: { id: a.tenantId },
        data: { name: 'Renamed clinic', contactPhone: null },
      });
      await owner.patient.update({
        where: { id: a.patientId },
        data: { lastName: 'Renamed', addressLine: null },
      });

      expect(await storedPrescription(draft.id)).toEqual(issuedRow);
      expect(
        ((await getEncounter(draft.id).expect(200)).body.data as EncounterBody)
          .prescription,
      ).toEqual(signed.prescription);
    });

    it('a voided consultation’s prescription cannot change', async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      await send(
        'post',
        `/encounters/${draft.id}/void`,
        { version: saved.version, reason: 'Wrong patient' },
        asDoctor(),
      ).expect(200);
      expectError(
        await putPrescription(draft.id, { items: [PARACETAMOL] }),
        409,
        'RECORD_FINALIZED',
      );
      expectError(await removePrescription(draft.id), 409, 'RECORD_FINALIZED');
    });

    it('a prescription saved while the doctor signs is either issued with the record or refused, never added afterwards', async () => {
      for (let attempt = 0; attempt < 10; attempt++) {
        const draft = await draftFor();
        const saved = await prescribed(draft.id, { items: [PARACETAMOL] });
        const [signResult, saveResult] = await Promise.all([
          sign(draft.id, saved.version),
          putPrescription(draft.id, { items: [AMOXICILLIN, PARACETAMOL] }),
        ]);
        expect(signResult.status).toBe(200);
        const stored = await storedPrescription(draft.id);
        expect(stored?.prescriptionNumber).toMatch(/^RX-\d{6}$/);
        if (saveResult.status === 200) {
          // The save went first: the signed record holds its two items.
          expect(stored?.items).toHaveLength(2);
        } else {
          expectError(saveResult, 409, 'RECORD_FINALIZED');
          expect(stored?.items).toHaveLength(1);
        }
        expect(
          (signResult.body.data as EncounterBody).prescription?.items,
        ).toHaveLength(stored!.items.length);
      }
    });
  });

  describe('audit and logs', () => {
    it('records saves, removals and issuing with field names only, never drug names or directions', async () => {
      const draft = await draftFor();
      await prescribed(draft.id, {
        items: [{ genericName: 'DRUG-MARKER', instructions: 'SIG-MARKER' }],
        notes: 'NOTES-MARKER',
      });
      await prescribed(draft.id, {
        items: [{ genericName: 'DRUG-MARKER', instructions: 'SIG-MARKER' }],
        notes: 'NOTES-MARKER',
      });
      await prescribed(draft.id, {
        items: [{ genericName: 'DRUG-MARKER', instructions: 'OTHER-SIG' }],
        notes: 'NOTES-MARKER',
      });
      const removed = (await removePrescription(draft.id).expect(200)).body
        .data as EncounterBody;
      const again = await prescribed(draft.id, {
        items: [{ genericName: 'DRUG-MARKER', instructions: 'SIG-MARKER' }],
      });
      await sign(draft.id, again.version).expect(200);
      expect(removed.prescription).toBeNull();

      expect(
        (await auditRows('encounter.prescription_saved')).map(
          (row) => row.changedFields,
        ),
      ).toEqual([['items', 'notes'], ['items'], ['items']]);
      expect(await auditRows('encounter.prescription_removed')).toEqual([
        expect.objectContaining({
          entityType: 'encounter',
          entityId: draft.id,
          changedFields: ['items', 'notes'],
        }),
      ]);
      expect(await auditRows('encounter.prescription_issued')).toHaveLength(1);
      const everyRow = await owner.auditLog.findMany();
      expect(JSON.stringify(everyRow, (_, value) => String(value))).not.toMatch(
        /MARKER/,
      );
    });

    it('keeps drug names, directions and notes out of the logs', async () => {
      const capture = captureOutput();
      try {
        const draft = await draftFor();
        const saved = await prescribed(draft.id, {
          items: [{ genericName: 'DRUG-MARKER', instructions: 'SIG-MARKER' }],
          notes: 'NOTES-MARKER',
        });
        await putPrescription(draft.id, {
          items: [{ genericName: 'DRUG-MARKER', instructions: '' }],
          notes: 'NOTES-MARKER'.repeat(200),
        }).expect(400);
        await sign(draft.id, saved.version).expect(200);
        await getEncounter(draft.id).expect(200);
      } finally {
        capture.restore();
      }
      expect(capture.text()).toContain('request completed');
      expect(capture.text()).not.toMatch(
        /DRUG-MARKER|SIG-MARKER|NOTES-MARKER|PatientMarker/,
      );
    });

    it('never lets the answer be cached', async () => {
      const draft = await draftFor();
      const res = await putPrescription(draft.id, {
        items: [PARACETAMOL],
      }).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
    });
  });

  describe('prescription templates (5.5b)', () => {
    it('answers the defaults, with version 0, until the first save', async () => {
      const profileId = await profileIdOf('a-doctor@example.com');
      expect((await getTemplate(profileId).expect(200)).body.data).toEqual({
        profileId,
        headerLines: [],
        footerNote: null,
        showClinicHours: false,
        embedSignature: true,
        paperSize: 'half_letter',
        version: 0,
        updatedAt: null,
        hasActiveSignature: true,
      });
    });

    it('the doctor creates and edits their own template, with optimistic locking', async () => {
      const profileId = await profileIdOf('a-doctor@example.com');
      const created = (
        await putTemplate(profileId, { ...TEMPLATE, version: 0 }).expect(200)
      ).body.data;
      expect(created).toMatchObject({ ...TEMPLATE, profileId, version: 1 });
      expectError(
        await putTemplate(profileId, { ...TEMPLATE, version: 0 }),
        409,
        'VERSION_CONFLICT',
      );
      const edited = (
        await putTemplate(profileId, {
          ...TEMPLATE,
          headerLines: ['Adult Cardiology', 'Fellow, PHA'],
          footerNote: null,
          version: 1,
        }).expect(200)
      ).body.data;
      expect(edited).toMatchObject({
        headerLines: ['Adult Cardiology', 'Fellow, PHA'],
        footerNote: null,
        version: 2,
      });
      expectError(
        await putTemplate(profileId, { ...TEMPLATE, version: 1 }),
        409,
        'VERSION_CONFLICT',
      );
      // A save that changes nothing keeps the version and writes no audit row.
      const unchanged = (
        await putTemplate(profileId, {
          ...TEMPLATE,
          headerLines: ['Adult Cardiology', 'Fellow, PHA'],
          footerNote: null,
          version: 2,
        }).expect(200)
      ).body.data;
      expect(unchanged.version).toBe(2);
      expect(
        (await auditRows('practitioner.prescription_template_saved')).map(
          (row) => [row.entityType, row.entityId, row.changedFields],
        ),
      ).toEqual([
        [
          'practitioner_profile',
          profileId,
          [
            'embedSignature',
            'footerNote',
            'headerLines',
            'paperSize',
            'showClinicHours',
          ],
        ],
        ['practitioner_profile', profileId, ['footerNote', 'headerLines']],
      ]);
    });

    it('validates the template', async () => {
      const profileId = await profileIdOf('a-doctor@example.com');
      const cases: [object, Record<string, string[]>][] = [
        [
          { ...TEMPLATE, headerLines: ['a', 'b', 'c', 'd'] },
          { headerLines: ['OUT_OF_RANGE'] },
        ],
        [
          { ...TEMPLATE, headerLines: ['x'.repeat(121)] },
          { headerLines: ['TOO_LONG'] },
        ],
        [{ ...TEMPLATE, headerLines: ['  '] }, { headerLines: ['REQUIRED'] }],
        [
          { ...TEMPLATE, footerNote: 'x'.repeat(301) },
          { footerNote: ['TOO_LONG'] },
        ],
        [{ ...TEMPLATE, paperSize: 'b5' }, { paperSize: ['INVALID_VALUE'] }],
        [{ ...TEMPLATE, version: -1 }, { version: ['OUT_OF_RANGE'] }],
        [
          { ...TEMPLATE, version: 0, profileId: 'x' },
          { profileId: ['UNKNOWN_FIELD'] },
        ],
      ];
      for (const [body, expected] of cases) {
        const res = await putTemplate(profileId, {
          version: 0,
          ...body,
        }).expect(400);
        expect(fieldCodes(res.body), JSON.stringify(body).slice(0, 80)).toEqual(
          expected,
        );
      }
      expect(await owner.prescriptionTemplate.count()).toBe(0);
    });

    it('a clinic admin or owner may set up a doctor’s template; other staff and other doctors may not', async () => {
      const profileId = await profileIdOf('a-doctor@example.com');
      const asAdmin = as(a, 'a-admin@example.com');
      await getTemplate(profileId, asAdmin).expect(200);
      await putTemplate(profileId, { ...TEMPLATE, version: 0 }, asAdmin).expect(
        200,
      );
      await previewTemplate(profileId, a.branchId, asAdmin).expect(200);
      await getTemplate(profileId, as(a, 'a-owner@example.com')).expect(200);
      for (const email of [
        'a-doctor2@example.com',
        'a-nurse@example.com',
        'a-recep@example.com',
      ]) {
        const token = as(a, email);
        expectError(
          await getTemplate(profileId, token),
          403,
          'NOT_PROFILE_OWNER',
        );
        expectError(
          await putTemplate(profileId, { ...TEMPLATE, version: 1 }, token),
          403,
          'NOT_PROFILE_OWNER',
        );
        expectError(
          await previewTemplate(profileId, a.branchId, token),
          403,
          'NOT_PROFILE_OWNER',
        );
      }
      expectError(await getTemplate(MISSING), 404, 'NOT_FOUND');
      expectError(
        await getTemplate(await profileIdOf('b-doctor@example.com', b)),
        404,
        'NOT_FOUND',
      );
    });

    it('previews a specimen for a branch, with a sample patient and no signature, and logs nothing', async () => {
      const profileId = await giveDoctorASchedule();
      await putTemplate(profileId, { ...TEMPLATE, version: 0 }).expect(200);
      const specimen = (
        await previewTemplate(profileId, a.branchId).expect(200)
      ).body.data;
      expect(specimen).toMatchObject({
        isDraft: false,
        isSpecimen: true,
        paperSize: 'a5',
        prescriptionNumber: null,
        issuedAt: null,
        header: {
          clinicName: 'clinic-a Clinic',
          branchName: 'Main',
          branchAddress: '12 Rizal St., Quezon City, Metro Manila',
          contactPhone: '+639171234567',
          prescriberName: 'Dr. a-doctor@example.com',
          specialization: 'Family Medicine',
          headerLines: TEMPLATE.headerLines,
          clinicHoursLines: ['Mon–Fri 9:00 AM–12:00 PM'],
        },
        patient: { date: '2026-12-07' },
        footer: {
          prcLicenseNumber: '0123456',
          ptrNumber: 'PTR-2026-77',
          footerNote: TEMPLATE.footerNote,
          signature: null,
          signatureLine: 'none',
        },
      });
      expect(specimen.items.length).toBeGreaterThan(0);
      expect(JSON.stringify(specimen)).not.toMatch(/PatientMarker/);
      expectError(
        await previewTemplate(profileId, undefined),
        400,
        'VALIDATION_FAILED',
      );
      expectError(
        await previewTemplate(profileId, b.branchId),
        404,
        'NOT_FOUND',
      );
      expect(await auditRows('encounter.prescription_printed')).toHaveLength(0);
    });

    it('never lets a template answer be cached', async () => {
      const profileId = await profileIdOf('a-doctor@example.com');
      for (const res of [
        await getTemplate(profileId).expect(200),
        await previewTemplate(profileId, a.branchId).expect(200),
      ]) {
        expect(res.headers['cache-control']).toBe('no-store');
      }
    });
  });

  describe('branch contact phone (5.5b, P6)', () => {
    const patchBranch = (body: object) =>
      send(
        'patch',
        `/branches/${a.branchId}`,
        body,
        as(a, 'a-owner@example.com'),
      );

    it('is set, returned and cleared; a number not in E.164 is refused', async () => {
      expect(
        (await patchBranch({ contactPhone: '+63281234567' }).expect(200)).body
          .data.contactPhone,
      ).toBe('+63281234567');
      expect(
        fieldCodes(
          (await patchBranch({ contactPhone: '0281234567' }).expect(400)).body,
        ),
      ).toEqual({ contactPhone: ['INVALID_FORMAT'] });
      expect(
        (await patchBranch({ contactPhone: null }).expect(200)).body.data
          .contactPhone,
      ).toBeNull();
    });

    it('is printed instead of the clinic’s phone when set', async () => {
      await patchBranch({ contactPhone: '+63281234567' }).expect(200);
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      await sign(draft.id, saved.version).expect(200);
      expect(await storedPrescription(draft.id)).toMatchObject({
        clinicContactPhone: '+63281234567',
      });
    });
  });

  describe('the print document (5.5b)', () => {
    it('previews a draft with live details, no number and no signature line, and logs the read', async () => {
      const profileId = await giveDoctorASchedule();
      await putTemplate(profileId, { ...TEMPLATE, version: 0 }).expect(200);
      const draft = await draftFor();
      await prescribed(draft.id, {
        items: [AMOXICILLIN],
        notes: 'Return after 7 days',
      });
      const document = (await printPrescription(draft.id).expect(200)).body
        .data;
      expect(document).toEqual({
        isDraft: true,
        isSpecimen: false,
        paperSize: 'a5',
        prescriptionNumber: null,
        issuedAt: null,
        header: {
          clinicName: 'clinic-a Clinic',
          branchName: 'Main',
          branchAddress: '12 Rizal St., Quezon City, Metro Manila',
          contactPhone: '+639171234567',
          contactEmail: 'clinic-a@clinic.test',
          prescriberName: 'Dr. a-doctor@example.com',
          specialization: 'Family Medicine',
          headerLines: TEMPLATE.headerLines,
          clinicHoursLines: ['Mon–Fri 9:00 AM–12:00 PM'],
        },
        patient: {
          fullName: 'Juana Santos PatientMarker',
          ageYears: 36,
          sex: 'female',
          address: '5 Mabini St., Pasig',
          date: '2026-12-07',
        },
        items: [{ position: 1, ...AMOXICILLIN }],
        notes: 'Return after 7 days',
        footer: {
          prescriberName: 'Dr. a-doctor@example.com',
          prcLicenseNumber: '0123456',
          ptrNumber: 'PTR-2026-77',
          footerNote: TEMPLATE.footerNote,
          signature: null,
          signatureLine: 'none',
        },
        verificationUrl: null,
      });
      expect(await auditRows('encounter.prescription_printed')).toEqual([
        expect.objectContaining({
          entityType: 'encounter',
          entityId: draft.id,
          actorMembershipId: member('a-doctor@example.com'),
          changedFields: [],
        }),
      ]);
    });

    it('prints an issued prescription from its snapshot only, whatever changes later', async () => {
      const profileId = await giveDoctorASchedule();
      await putTemplate(profileId, { ...TEMPLATE, version: 0 }).expect(200);
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      await sign(draft.id, saved.version).expect(200);
      const issued = (await printPrescription(draft.id).expect(200)).body.data;
      expect(issued).toMatchObject({
        isDraft: false,
        prescriptionNumber: 'RX-000001',
        issuedAt: NOW,
        paperSize: 'a5',
        header: {
          headerLines: TEMPLATE.headerLines,
          clinicHoursLines: ['Mon–Fri 9:00 AM–12:00 PM'],
        },
        patient: { date: '2026-12-07' },
        footer: {
          footerNote: TEMPLATE.footerNote,
          signature: FIXTURE_SIGNATURE,
          signatureLine: 'embedded',
        },
      });

      // The doctor replaces the stored signature: the issued page keeps the old one.
      await owner.practitionerSignature.updateMany({
        where: { practitionerProfileId: profileId },
        data: {
          retiredAt: new Date(NOW),
          retiredByMembershipId: member('a-doctor@example.com'),
        },
      });
      const replacementPng = createSampleSignaturePng({
        widthPx: 600,
        heightPx: 200,
      });
      await owner.practitionerSignature.create({
        data: {
          tenantId: a.tenantId,
          practitionerProfileId: profileId,
          image: new Uint8Array(replacementPng),
          contentType: 'image/png',
          byteSize: replacementPng.length,
          widthPx: 600,
          heightPx: 200,
          sha256: createHash('sha256').update(replacementPng).digest('hex'),
          uploadedByMembershipId: member('a-doctor@example.com'),
        },
      });
      await putTemplate(profileId, {
        ...TEMPLATE,
        headerLines: [],
        footerNote: null,
        showClinicHours: false,
        paperSize: 'letter',
        version: 1,
      }).expect(200);
      await owner.practitionerSchedule.deleteMany({});
      await owner.practitionerProfile.update({
        where: { id: profileId },
        data: { displayName: 'Renamed', ptrNumber: null },
      });
      await owner.branch.update({
        where: { id: a.branchId },
        data: { name: 'Renamed', contactPhone: '+63281234567' },
      });
      clock.setTime('2026-12-20T01:00:00.000Z');
      expect((await printPrescription(draft.id).expect(200)).body.data).toEqual(
        issued,
      );
    });

    it('a template without clinic hours prints none', async () => {
      const profileId = await giveDoctorASchedule();
      await putTemplate(profileId, {
        ...TEMPLATE,
        showClinicHours: false,
        version: 0,
      }).expect(200);
      const draft = await draftFor();
      await prescribed(draft.id);
      expect(
        (await printPrescription(draft.id).expect(200)).body.data.header
          .clinicHoursLines,
      ).toEqual([]);
    });

    it('needs a prescription that is not voided, and is for clinical roles only', async () => {
      const draft = await draftFor();
      expectError(await printPrescription(draft.id), 404, 'NOT_FOUND');
      expectError(await printPrescription(MISSING), 404, 'NOT_FOUND');
      const saved = await prescribed(draft.id);
      await printPrescription(draft.id, asNurse()).expect(200);
      for (const email of ['a-recep@example.com', 'a-admin@example.com']) {
        expectError(
          await printPrescription(draft.id, as(a, email)),
          403,
          'FORBIDDEN',
        );
      }
      await send(
        'post',
        `/encounters/${draft.id}/void`,
        { version: saved.version, reason: 'Wrong patient' },
        asDoctor(),
      ).expect(200);
      expectError(await printPrescription(draft.id), 409, 'CONFLICT');
    });

    it('a print that cannot be logged fails and returns nothing', async () => {
      const draft = await draftFor();
      await prescribed(draft.id, {
        items: [{ genericName: 'DRUG-MARKER', instructions: 'x' }],
      });
      await owner.$executeRawUnsafe(
        `REVOKE INSERT ON audit_logs FROM doctayo_app`,
      );
      try {
        const res = await printPrescription(draft.id);
        expectError(res, 500, 'INTERNAL_ERROR');
        expect(res.body.data).toBeUndefined();
        expect(JSON.stringify(res.body)).not.toMatch(/MARKER/);
      } finally {
        await owner.$executeRawUnsafe(
          `GRANT INSERT ON audit_logs TO doctayo_app`,
        );
      }
    });

    it('another clinic’s prescription is NOT_FOUND', async () => {
      const tokenB = asDoctorB();
      const draftB = await draftFor({
        clinic: b,
        doctorEmail: 'b-doctor@example.com',
        token: tokenB,
      });
      await prescribed(draftB.id, { items: [PARACETAMOL] }, tokenB);
      expectError(await printPrescription(draftB.id), 404, 'NOT_FOUND');
    });
  });

  describe('the PDF (5.5d-1)', () => {
    const issuedPrescription = async () => {
      const profileId = await giveDoctorASchedule();
      await putTemplate(profileId, { ...TEMPLATE, version: 0 }).expect(200);
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      await sign(draft.id, saved.version).expect(200);
      return { encounterId: draft.id, profileId };
    };

    it('downloads an issued prescription as a PDF of its snapshot, never cached, and logs the read', async () => {
      const { encounterId } = await issuedPrescription();
      const res = await downloadPrescriptionPdf(encounterId).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="RX-000001.pdf"',
      );
      expect(res.headers['cache-control']).toBe('no-store');
      const pdfBytes = res.body as Buffer;
      expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');

      const pdf = await readPdf(pdfBytes);
      expect(pdf.pages[0]!.widthPt).toBeCloseTo(419.53, 0); // the template's A5
      for (const expected of [
        'RX-000001',
        'clinic-a Clinic',
        'Dr. a-doctor@example.com',
        'Diplomate, Philippine Academy of Family Physicians',
        'Mon–Fri 9:00 AM–12:00 PM',
        'Juana Santos PatientMarker',
        'Amoxicillin',
        '(Amoxil)',
        'Paracetamol',
        'PRC No. 0123456',
        'PTR No. PTR-2026-77',
      ]) {
        expect(pdf.text).toContain(expected);
      }
      expect(pdf.pages.at(-1)!.imageCount).toBe(1); // the stored signature

      expect(await auditRows('encounter.prescription_pdf_downloaded')).toEqual([
        expect.objectContaining({
          tenantId: a.tenantId,
          entityType: 'encounter',
          entityId: encounterId,
          actorMembershipId: member('a-doctor@example.com'),
        }),
      ]);
    });

    it('gives the same pages whatever changes after issuing', async () => {
      const { encounterId, profileId } = await issuedPrescription();
      const before = await readPdf(
        (await downloadPrescriptionPdf(encounterId).expect(200)).body as Buffer,
      );
      await putTemplate(profileId, {
        ...TEMPLATE,
        headerLines: [],
        paperSize: 'letter',
        version: 1,
      }).expect(200);
      await owner.practitionerProfile.update({
        where: { id: profileId },
        data: { displayName: 'Renamed' },
      });
      clock.setTime('2026-12-20T01:00:00.000Z');
      const after = await readPdf(
        (await downloadPrescriptionPdf(encounterId).expect(200)).body as Buffer,
      );
      expect(after.pages).toEqual(before.pages);
    });

    it('is for issued prescriptions only, not voided, and for clinical roles only', async () => {
      const draft = await draftFor();
      expectError(await downloadPrescriptionPdf(draft.id), 404, 'NOT_FOUND');
      expectError(await downloadPrescriptionPdf(MISSING), 404, 'NOT_FOUND');
      const saved = await prescribed(draft.id);
      expectError(
        await downloadPrescriptionPdf(draft.id),
        409,
        'PRESCRIPTION_NOT_ISSUED',
      );
      for (const email of [
        'a-recep@example.com',
        'a-admin@example.com',
        'a-owner@example.com',
      ]) {
        expectError(
          await downloadPrescriptionPdf(draft.id, as(a, email)),
          403,
          'FORBIDDEN',
        );
      }
      await send(
        'post',
        `/encounters/${draft.id}/void`,
        { version: saved.version, reason: 'Wrong patient' },
        asDoctor(),
      ).expect(200);
      expectError(await downloadPrescriptionPdf(draft.id), 409, 'CONFLICT');
      expect(
        await auditRows('encounter.prescription_pdf_downloaded'),
      ).toHaveLength(0);
    });

    it('the nurse downloads it too', async () => {
      const { encounterId } = await issuedPrescription();
      const res = await downloadPrescriptionPdf(encounterId, asNurse()).expect(
        200,
      );
      expect(res.headers['content-type']).toBe('application/pdf');
    });

    it('a download that cannot be logged fails and returns no PDF', async () => {
      const { encounterId } = await issuedPrescription();
      await owner.$executeRawUnsafe(
        `REVOKE INSERT ON audit_logs FROM doctayo_app`,
      );
      try {
        const res = await downloadPrescriptionPdf(encounterId);
        expectError(res, 500, 'INTERNAL_ERROR');
        expect(res.headers['content-type']).toMatch(/json/);
      } finally {
        await owner.$executeRawUnsafe(
          `GRANT INSERT ON audit_logs TO doctayo_app`,
        );
      }
    });

    it('another clinic’s prescription is NOT_FOUND', async () => {
      const tokenB = asDoctorB();
      const draftB = await draftFor({
        clinic: b,
        doctorEmail: 'b-doctor@example.com',
        token: tokenB,
      });
      const savedB = await prescribed(
        draftB.id,
        { items: [PARACETAMOL] },
        tokenB,
      );
      await sign(draftB.id, savedB.version, tokenB).expect(200);
      expectError(await downloadPrescriptionPdf(draftB.id), 404, 'NOT_FOUND');
    });
  });

  describe('email to the patient (5.5d-2)', () => {
    const PATIENT_EMAIL = 'juana.patient@example.com';
    const emailPrescription = (
      id: string,
      body: object = {},
      token = asDoctor(),
    ) => send('post', `/encounters/${id}/prescription/email`, body, token);
    const issuedPrescription = async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      await sign(draft.id, saved.version).expect(200);
      return draft.id;
    };
    const queuedPrescriptionMails = () =>
      owner.$queryRawUnsafe<{ payload: unknown }[]>(
        `SELECT payload FROM nest_outbox.messages WHERE topic = 'mail.prescription'`,
      );
    const giveThePatientAnEmail = () =>
      owner.patient.update({
        where: { id: a.patientId },
        data: { email: PATIENT_EMAIL },
      });

    beforeEach(() => {
      mailbox(app).clear();
    });

    it('emails the issued prescription to the patient, the PDF attached and no medicine in the text, and logs it', async () => {
      await giveThePatientAnEmail();
      const encounterId = await issuedPrescription();
      const res = await emailPrescription(encounterId).expect(202);
      expect(res.body).toEqual({ data: { queuedAt: NOW, to: PATIENT_EMAIL } });
      expect(res.headers['cache-control']).toBe('no-store');

      // Queued with ids and the address only: no PDF and no medicine.
      const queued = await queuedPrescriptionMails();
      expect(queued).toHaveLength(1);
      const queuedText = JSON.stringify(queued[0]!.payload);
      expect(queuedText).toContain(PATIENT_EMAIL);
      expect(queuedText).not.toMatch(/Amoxicillin|Paracetamol|JVBER/);
      mailbox(app).assertNotSent();

      await deliverMail(app);
      expect(mailbox(app).mails).toHaveLength(1);
      const mail = mailbox(app).assertSent({ to: PATIENT_EMAIL });
      expect(mail.subject).toBe(
        'Your prescription from clinic-a Clinic (RX-000001)',
      );
      expect(mail.from.name).toBe('clinic-a Clinic');
      expect(mail.from.address).not.toBe('clinic-a@clinic.test');
      expect(mail.message.replyTo).toEqual([
        expect.objectContaining({ address: 'clinic-a@clinic.test' }),
      ]);
      for (const body of [mail.html!, mail.text!]) {
        expect(body).toContain('clinic-a Clinic');
        expect(body).toContain('Dr. a-doctor@example.com');
        expect(body).toContain('December 7, 2026');
        expect(body).toContain('RX-000001');
        expect(body).not.toMatch(/Amoxicillin|Amoxil|Paracetamol|capsule/);
      }

      expect(mail.attachments).toHaveLength(1);
      const attachment = mail.attachment('RX-000001.pdf');
      expect(attachment.contentType).toBe('application/pdf');
      const pdf = await readPdf(Buffer.from(attachment.content));
      expect(pdf.text).toContain('RX-000001');
      expect(pdf.text).toContain('Amoxicillin');
      expect(pdf.pages.at(-1)!.imageCount).toBe(1);

      const auditEntries = await auditRows('encounter.prescription_emailed');
      expect(auditEntries).toEqual([
        expect.objectContaining({
          tenantId: a.tenantId,
          entityType: 'encounter',
          entityId: encounterId,
          actorMembershipId: member('a-doctor@example.com'),
          changedFields: ['patientEmail'],
        }),
      ]);
      expect(JSON.stringify(auditEntries)).not.toContain(PATIENT_EMAIL);
    });

    it('sends to another address with a personal message above the text, and records both by name only', async () => {
      await giveThePatientAnEmail();
      const encounterId = await issuedPrescription();
      const res = await emailPrescription(encounterId, {
        to: 'Carer.Of.Juana@Example.com',
        message: 'Hello <b>Juana</b>, here is your prescription.',
      }).expect(202);
      expect(res.body.data.to).toBe('carer.of.juana@example.com');

      await deliverMail(app);
      const mail = mailbox(app).assertSent({
        to: 'carer.of.juana@example.com',
      });
      mailbox(app).assertNotSent({ to: PATIENT_EMAIL });
      expect(mail.html).toContain(
        'Hello &lt;b&gt;Juana&lt;/b&gt;, here is your prescription.',
      );
      expect(mail.html!.indexOf('Hello &lt;b&gt;')).toBeLessThan(
        mail.html!.indexOf('Dr. a-doctor@example.com'),
      );
      const [auditEntry] = await auditRows('encounter.prescription_emailed');
      expect(auditEntry!.changedFields).toEqual(['otherEmail', 'message']);
      expect(JSON.stringify(auditEntry)).not.toMatch(/carer|Hello/i);
    });

    it('needs an address, a valid one, and a short message; nothing is queued on a refusal', async () => {
      const encounterId = await issuedPrescription();
      expectError(
        await emailPrescription(encounterId),
        422,
        'PATIENT_EMAIL_MISSING',
      );
      expectError(
        await emailPrescription(encounterId, { to: 'not-an-address' }),
        400,
        'VALIDATION_FAILED',
      );
      expectError(
        await emailPrescription(encounterId, {
          to: 'carer@example.com',
          message: 'x'.repeat(501),
        }),
        400,
        'VALIDATION_FAILED',
      );
      await emailPrescription(encounterId, {
        to: 'carer@example.com',
        message: 'x'.repeat(500),
      }).expect(202);
      expect(await queuedPrescriptionMails()).toHaveLength(1);
      expect(await auditRows('encounter.prescription_emailed')).toHaveLength(1);
    });

    it('the same Idempotency-Key twice sends one email', async () => {
      await giveThePatientAnEmail();
      const encounterId = await issuedPrescription();
      const key = '6f0c1b9e-2d4a-4f7e-8c3b-5a9d1e2f3a4b';
      const first = await emailPrescription(encounterId)
        .set('Idempotency-Key', key)
        .expect(202);
      clock.advance(60_000);
      const second = await emailPrescription(encounterId)
        .set('Idempotency-Key', key)
        .expect(202);
      expect(second.body).toEqual(first.body);
      await deliverMail(app);
      expect(mailbox(app).mails).toHaveLength(1);
      expect(await auditRows('encounter.prescription_emailed')).toHaveLength(1);
    });

    it('an email that cannot be logged is not queued and never sent', async () => {
      await giveThePatientAnEmail();
      const encounterId = await issuedPrescription();
      await owner.$executeRawUnsafe(
        `REVOKE INSERT ON audit_logs FROM doctayo_app`,
      );
      try {
        expectError(
          await emailPrescription(encounterId),
          500,
          'INTERNAL_ERROR',
        );
      } finally {
        await owner.$executeRawUnsafe(
          `GRANT INSERT ON audit_logs TO doctayo_app`,
        );
      }
      expect(await queuedPrescriptionMails()).toHaveLength(0);
      await deliverMail(app);
      mailbox(app).assertNotSent();
    });

    it('allows 20 emails per user every hour', async () => {
      await giveThePatientAnEmail();
      const encounterId = await issuedPrescription();
      for (let attempt = 0; attempt < 20; attempt++) {
        await emailPrescription(encounterId).expect(202);
      }
      const limited = await emailPrescription(encounterId);
      expectError(limited, 429, 'RATE_LIMITED');
      expect(limited.headers['retry-after']).toBeDefined();
      // Another user has their own allowance.
      await emailPrescription(encounterId, {}, asNurse()).expect(202);
    });

    it('is for issued prescriptions only, not voided, and for clinical roles only', async () => {
      await giveThePatientAnEmail();
      const draft = await draftFor();
      expectError(await emailPrescription(draft.id), 404, 'NOT_FOUND');
      expectError(await emailPrescription(MISSING), 404, 'NOT_FOUND');
      const saved = await prescribed(draft.id);
      expectError(
        await emailPrescription(draft.id),
        409,
        'PRESCRIPTION_NOT_ISSUED',
      );
      for (const email of [
        'a-recep@example.com',
        'a-admin@example.com',
        'a-owner@example.com',
      ]) {
        expectError(
          await emailPrescription(draft.id, {}, as(a, email)),
          403,
          'FORBIDDEN',
        );
      }
      await send(
        'post',
        `/encounters/${draft.id}/void`,
        { version: saved.version, reason: 'Wrong patient' },
        asDoctor(),
      ).expect(200);
      expectError(await emailPrescription(draft.id), 409, 'CONFLICT');
      expect(await queuedPrescriptionMails()).toHaveLength(0);
      expect(await auditRows('encounter.prescription_emailed')).toHaveLength(0);
    });

    it('the nurse sends it too', async () => {
      await giveThePatientAnEmail();
      const encounterId = await issuedPrescription();
      await emailPrescription(encounterId, {}, asNurse()).expect(202);
      await deliverMail(app);
      mailbox(app).assertSent({ to: PATIENT_EMAIL });
    });

    it('has no Reply-To when the prescription was issued without a clinic email', async () => {
      await giveThePatientAnEmail();
      await owner.tenant.update({
        where: { id: a.tenantId },
        data: { contactEmail: null },
      });
      const encounterId = await issuedPrescription();
      // Set after issuing: the issued prescription keeps what it was issued with.
      await owner.tenant.update({
        where: { id: a.tenantId },
        data: { contactEmail: 'later@clinic.test' },
      });
      await emailPrescription(encounterId).expect(202);
      await deliverMail(app);
      const mail = mailbox(app).assertSent({ to: PATIENT_EMAIL });
      expect(mail.message.replyTo).toEqual([]);
      expect(mail.from.name).toBe('clinic-a Clinic');
    });

    it('another clinic’s prescription is NOT_FOUND and nothing is sent', async () => {
      const tokenB = asDoctorB();
      const draftB = await draftFor({
        clinic: b,
        doctorEmail: 'b-doctor@example.com',
        token: tokenB,
      });
      const savedB = await prescribed(
        draftB.id,
        { items: [PARACETAMOL] },
        tokenB,
      );
      await sign(draftB.id, savedB.version, tokenB).expect(200);
      expectError(
        await emailPrescription(draftB.id, { to: 'carer@example.com' }),
        404,
        'NOT_FOUND',
      );
      expect(await queuedPrescriptionMails()).toHaveLength(0);
    });
  });

  describe('share links (5.5d-3)', () => {
    const THIRTY_DAYS_MS = 30 * 24 * 60 * 60 * 1000;
    const shareLinkPath = (id: string) =>
      `/encounters/${id}/prescription/share-link`;
    const createShareLink = (id: string, token = asDoctor()) =>
      send('post', shareLinkPath(id), undefined, token);
    const getShareLink = (id: string, token = asDoctor()) =>
      send('get', shareLinkPath(id), undefined, token);
    const revokeShareLink = (id: string, token = asDoctor()) =>
      send('delete', shareLinkPath(id), undefined, token);
    const openPublic = (linkToken: string) =>
      http().get(`${API}/public/prescriptions/${linkToken}`);
    const downloadPublicPdf = (linkToken: string) =>
      readBinaryBody(
        http().get(`${API}/public/prescriptions/${linkToken}/pdf`),
      );
    const tokenOf = (url: string) => url.split('/rx/')[1]!;
    /** A token with a valid MAC for a link that does not exist. */
    const createShareLinkTokenForUnknownLink = () =>
      createShareLinkToken({
        linkId: MISSING,
        secret: app.get<ConfigType<typeof prescriptionSharingConfig>>(
          prescriptionSharingConfig.KEY,
        ).linkSecret,
      });
    const issuedPrescription = async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      await sign(draft.id, saved.version).expect(200);
      return draft.id;
    };
    const createdLink = async (encounterId: string) =>
      (await createShareLink(encounterId).expect(201)).body.data as {
        url: string;
        expiresAt: string;
        createdAt: string;
      };
    const storedLinks = () =>
      owner.prescriptionShareLink.findMany({ orderBy: { createdAt: 'asc' } });
    /** A 404 body without its request id, to compare one 404 with another. */
    const notFoundShape = (res: {
      status: number;
      body: { error: object };
    }) => {
      expect(res.status).toBe(404);
      const { requestId: _requestId, ...shape } = res.body.error as {
        requestId?: string;
      };
      return shape;
    };

    it('creates one link for an issued prescription, answers the same active link again, and logs the creation', async () => {
      const encounterId = await issuedPrescription();
      expect((await getShareLink(encounterId).expect(200)).body).toEqual({
        data: null,
      });
      const created = await createShareLink(encounterId).expect(201);
      expect(created.headers['cache-control']).toBe('no-store');
      const link = created.body.data;
      expect(link).toEqual({
        url: expect.stringMatching(/\/rx\/[A-Za-z0-9_-]{43}$/),
        createdAt: NOW,
        expiresAt: new Date(Date.parse(NOW) + THIRTY_DAYS_MS).toISOString(),
      });
      clock.advance(60_000);
      expect(
        (await createShareLink(encounterId).expect(201)).body.data,
      ).toEqual(link);
      expect((await getShareLink(encounterId).expect(200)).body.data).toEqual(
        link,
      );
      const rows = await storedLinks();
      expect(rows).toHaveLength(1);
      // Nothing stored is enough to rebuild the URL.
      expect(JSON.stringify(rows)).not.toContain(tokenOf(link.url));
      expect(
        await auditRows('encounter.prescription_share_link_created'),
      ).toEqual([
        expect.objectContaining({
          tenantId: a.tenantId,
          entityType: 'encounter',
          entityId: encounterId,
          actorMembershipId: member('a-doctor@example.com'),
        }),
      ]);
    });

    it('opens the issued prescription without signing in, never cached or indexed, and logs the open without an IP', async () => {
      const encounterId = await issuedPrescription();
      const link = await createdLink(encounterId);
      const res = await openPublic(tokenOf(link.url)).expect(200);
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-robots-tag']).toBe('noindex');
      expect(res.headers['referrer-policy']).toBe('no-referrer');
      expect(res.body.data).toMatchObject({
        status: 'valid',
        expiresAt: link.expiresAt,
        prescription: {
          isDraft: false,
          prescriptionNumber: 'RX-000001',
          verificationUrl: link.url,
          header: expect.objectContaining({ clinicName: 'clinic-a Clinic' }),
          patient: expect.objectContaining({
            fullName: 'Juana Santos PatientMarker',
          }),
          items: [
            expect.objectContaining({ genericName: 'Amoxicillin' }),
            expect.objectContaining({ genericName: 'Paracetamol' }),
          ],
        },
      });
      const [linkRow] = await storedLinks();
      expect(await auditRows('prescription.share_link_opened')).toEqual([
        expect.objectContaining({
          tenantId: a.tenantId,
          entityType: 'prescription_share_link',
          entityId: linkRow!.id,
          actorUserId: null,
          actorMembershipId: null,
          ip: null,
        }),
      ]);
    });

    it('downloads the PDF from the link, with the verification QR, and logs the download without an actor', async () => {
      const encounterId = await issuedPrescription();
      const link = await createdLink(encounterId);
      const res = await downloadPublicPdf(tokenOf(link.url)).expect(200);
      expect(res.headers['content-type']).toBe('application/pdf');
      expect(res.headers['content-disposition']).toBe(
        'attachment; filename="RX-000001.pdf"',
      );
      expect(res.headers['cache-control']).toBe('no-store');
      expect(res.headers['x-robots-tag']).toBe('noindex');
      const pdf = await readPdf(res.body as Buffer);
      expect(pdf.text).toContain('RX-000001');
      expect(pdf.text).toContain('Scan to verify');
      expect(pdf.pages.at(-1)!.imageCount).toBe(2); // the signature and the QR
      expect(await auditRows('encounter.prescription_pdf_downloaded')).toEqual([
        expect.objectContaining({
          tenantId: a.tenantId,
          entityId: encounterId,
          actorUserId: null,
          actorMembershipId: null,
          ip: null,
        }),
      ]);
    });

    it('the signed-in PDF and print document carry the QR only while a link is active', async () => {
      const encounterId = await issuedPrescription();
      const imageCountOfPdf = async () =>
        (
          await readPdf(
            (await downloadPrescriptionPdf(encounterId).expect(200))
              .body as Buffer,
          )
        ).pages.at(-1)!.imageCount;
      const verificationUrl = async () =>
        (await printPrescription(encounterId).expect(200)).body.data
          .verificationUrl;
      expect(await imageCountOfPdf()).toBe(1);
      expect(await verificationUrl()).toBeNull();
      const link = await createdLink(encounterId);
      expect(await imageCountOfPdf()).toBe(2);
      expect(await verificationUrl()).toBe(link.url);
      await revokeShareLink(encounterId).expect(200);
      expect(await imageCountOfPdf()).toBe(1);
      expect(await verificationUrl()).toBeNull();
    });

    it('revoking ends the link at once; a new link has a new URL', async () => {
      const encounterId = await issuedPrescription();
      const first = await createdLink(encounterId);
      const revoked = await revokeShareLink(encounterId).expect(200);
      expect(revoked.body).toEqual({ data: null });
      expect(
        (await getShareLink(encounterId).expect(200)).body.data,
      ).toBeNull();
      notFoundShape(await openPublic(tokenOf(first.url)));
      notFoundShape(await downloadPublicPdf(tokenOf(first.url)));
      expectError(await revokeShareLink(encounterId), 404, 'NOT_FOUND');
      const second = await createdLink(encounterId);
      expect(second.url).not.toBe(first.url);
      await openPublic(tokenOf(second.url)).expect(200);
      const [revokedRow] = await storedLinks();
      expect(revokedRow).toMatchObject({
        revokedAt: new Date(NOW),
        revokedByMembershipId: member('a-doctor@example.com'),
      });
      expect(
        await auditRows('encounter.prescription_share_link_revoked'),
      ).toEqual([
        expect.objectContaining({
          entityType: 'encounter',
          entityId: encounterId,
          actorMembershipId: member('a-doctor@example.com'),
        }),
      ]);
    });

    it('an expired link answers like an unknown one; a new link can then be made', async () => {
      const encounterId = await issuedPrescription();
      const link = await createdLink(encounterId);
      const unknownShape = notFoundShape(
        await openPublic(createShareLinkTokenForUnknownLink()),
      );
      clock.setTime(new Date(Date.parse(NOW) + THIRTY_DAYS_MS - 1000));
      await openPublic(tokenOf(link.url)).expect(200);
      clock.setTime(new Date(Date.parse(NOW) + THIRTY_DAYS_MS));
      expect(notFoundShape(await openPublic(tokenOf(link.url)))).toEqual(
        unknownShape,
      );
      expect(
        (await getShareLink(encounterId).expect(200)).body.data,
      ).toBeNull();
      expectError(await revokeShareLink(encounterId), 404, 'NOT_FOUND');
      const renewed = await createdLink(encounterId);
      expect(renewed.url).not.toBe(link.url);
      expect(await storedLinks()).toHaveLength(2);
    });

    it('an unknown, malformed or forged token, a revoked link and a suspended clinic all get the same 404', async () => {
      const encounterId = await issuedPrescription();
      const link = await createdLink(encounterId);
      const linkToken = tokenOf(link.url);
      const unknownShape = notFoundShape(
        await openPublic(createShareLinkTokenForUnknownLink()),
      );
      const forgedToken =
        linkToken.slice(0, -1) + (linkToken.at(-1) === 'A' ? 'B' : 'A');
      for (const badToken of [
        'abc',
        'A'.repeat(43),
        forgedToken,
        'A'.repeat(500),
      ]) {
        expect(notFoundShape(await openPublic(badToken)), badToken).toEqual(
          unknownShape,
        );
        expect(notFoundShape(await downloadPublicPdf(badToken))).toEqual(
          unknownShape,
        );
      }
      await owner.tenant.update({
        where: { id: a.tenantId },
        data: { status: 'suspended' },
      });
      expect(notFoundShape(await openPublic(linkToken))).toEqual(unknownShape);
      expect(notFoundShape(await downloadPublicPdf(linkToken))).toEqual(
        unknownShape,
      );
      expect(await auditRows('prescription.share_link_opened')).toHaveLength(0);
    });

    it('a voided draft’s prescription gets no link (only a draft can be voided, so an issued prescription stays shareable)', async () => {
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      await send(
        'post',
        `/encounters/${draft.id}/void`,
        { version: saved.version, reason: 'Wrong patient' },
        asDoctor(),
      ).expect(200);
      expectError(await createShareLink(draft.id), 409, 'CONFLICT');
      expectError(await getShareLink(draft.id), 409, 'CONFLICT');
      expect(await storedLinks()).toHaveLength(0);
    });

    it('is for issued prescriptions only, and for clinical roles only', async () => {
      const draft = await draftFor();
      expectError(await createShareLink(draft.id), 404, 'NOT_FOUND');
      expectError(await createShareLink(MISSING), 404, 'NOT_FOUND');
      await prescribed(draft.id);
      expectError(
        await createShareLink(draft.id),
        409,
        'PRESCRIPTION_NOT_ISSUED',
      );
      for (const email of [
        'a-recep@example.com',
        'a-admin@example.com',
        'a-owner@example.com',
      ]) {
        for (const call of [createShareLink, getShareLink, revokeShareLink]) {
          expectError(await call(draft.id, as(a, email)), 403, 'FORBIDDEN');
        }
      }
      expect(await storedLinks()).toHaveLength(0);
    });

    it('the nurse creates, reads and revokes a link too', async () => {
      const encounterId = await issuedPrescription();
      await createShareLink(encounterId, asNurse()).expect(201);
      await getShareLink(encounterId, asNurse()).expect(200);
      await revokeShareLink(encounterId, asNurse()).expect(200);
    });

    it('two creates at the same moment make one link and answer it twice', async () => {
      const encounterId = await issuedPrescription();
      const [first, second] = await Promise.all([
        createShareLink(encounterId),
        createShareLink(encounterId),
      ]);
      expect([first.status, second.status]).toEqual([201, 201]);
      expect(second.body.data.url).toBe(first.body.data.url);
      expect(await storedLinks()).toHaveLength(1);
    });

    it('another clinic’s prescription is NOT_FOUND, and its link opens only its own', async () => {
      const tokenB = asDoctorB();
      const draftB = await draftFor({
        clinic: b,
        doctorEmail: 'b-doctor@example.com',
        token: tokenB,
      });
      const savedB = await prescribed(
        draftB.id,
        { items: [PARACETAMOL] },
        tokenB,
      );
      await sign(draftB.id, savedB.version, tokenB).expect(200);
      for (const call of [createShareLink, getShareLink, revokeShareLink]) {
        expectError(await call(draftB.id), 404, 'NOT_FOUND');
      }
      const linkB = (await createShareLink(draftB.id, tokenB).expect(201)).body
        .data as { url: string };
      const opened = await openPublic(tokenOf(linkB.url)).expect(200);
      expect(opened.body.data.prescription.header.clinicName).toBe(
        'clinic-b Clinic',
      );
    });

    it('allows 30 public requests per minute from one address', async () => {
      const encounterId = await issuedPrescription();
      const linkToken = tokenOf((await createdLink(encounterId)).url);
      for (let attempt = 0; attempt < 30; attempt++) {
        await openPublic(linkToken).expect(200);
      }
      const limited = await openPublic(linkToken);
      expectError(limited, 429, 'RATE_LIMITED');
      expect(limited.headers['retry-after']).toBeDefined();
    });

    it('never writes the token to the logs', async () => {
      const encounterId = await issuedPrescription();
      const linkToken = tokenOf((await createdLink(encounterId)).url);
      const forgedToken = `${linkToken.slice(0, 42)}${linkToken.at(-1) === 'A' ? 'B' : 'A'}`;
      const capture = captureOutput();
      try {
        await openPublic(linkToken).expect(200);
        await downloadPublicPdf(linkToken).expect(200);
        await openPublic(forgedToken).expect(404);
        await downloadPublicPdf(forgedToken).expect(404);
      } finally {
        capture.restore();
      }
      const logged = capture.text();
      expect(logged).toContain('/public/prescriptions/');
      expect(logged).not.toContain(linkToken);
      expect(logged).not.toContain(forgedToken);
      expect(logged).not.toContain(linkToken.slice(0, 22));
    });
  });

  describe('stored signatures (5.5c)', () => {
    const SIGNATURE_PNG = createSampleSignaturePng({
      widthPx: 500,
      heightPx: 150,
    });
    const SIGNATURE_BASE64 = SIGNATURE_PNG.toString('base64');
    const signaturePath = (profileId: string) =>
      `/practitioners/${profileId}/signature`;
    const getSignature = (profileId: string, token = asDoctor()) =>
      send('get', signaturePath(profileId), undefined, token);
    const putSignature = (
      profileId: string,
      body: object,
      token = asDoctor(),
    ) => send('put', signaturePath(profileId), body, token);
    const removeSignature = (profileId: string, token = asDoctor()) =>
      send('delete', signaturePath(profileId), undefined, token);
    const activeSignatures = (profileId: string) =>
      owner.practitionerSignature.findMany({
        where: { practitionerProfileId: profileId, retiredAt: null },
      });

    it('the doctor stores, reads and replaces their own signature after re-entering the password', async () => {
      await setPasswords(owner, ['a-doctor@example.com']);
      const profileId = await profileIdOf('a-doctor@example.com');
      const [fixtureSignature] = await activeSignatures(profileId);

      const stored = (
        await putSignature(profileId, {
          imageBase64: SIGNATURE_BASE64,
          currentPassword: TEST_PASSWORD,
        }).expect(200)
      ).body.data;
      expect(stored).toEqual({
        id: expect.any(String),
        imageDataUrl: `data:image/png;base64,${SIGNATURE_BASE64}`,
        contentType: 'image/png',
        widthPx: 500,
        heightPx: 150,
        uploadedAt: NOW,
      });
      expect((await getSignature(profileId).expect(200)).body.data).toEqual(
        stored,
      );
      expect((await activeSignatures(profileId)).map((row) => row.id)).toEqual([
        stored.id,
      ]);
      expect(
        await owner.practitionerSignature.findUniqueOrThrow({
          where: { id: fixtureSignature!.id },
        }),
      ).toMatchObject({
        retiredAt: new Date(NOW),
        retiredByMembershipId: member('a-doctor@example.com'),
      });

      // A canvas's data URL works as well.
      const replaced = (
        await putSignature(profileId, {
          imageBase64: `data:image/png;base64,${FIXTURE_SIGNATURE_PNG.toString('base64')}`,
          currentPassword: TEST_PASSWORD,
        }).expect(200)
      ).body.data;
      expect(replaced.id).not.toBe(stored.id);
      expect(await activeSignatures(profileId)).toHaveLength(1);
      expect(
        (await auditRows('practitioner.signature_uploaded')).map((row) => [
          row.entityType,
          row.entityId,
          row.changedFields,
        ]),
      ).toEqual([
        ['practitioner_profile', profileId, ['signature']],
        ['practitioner_profile', profileId, ['signature']],
      ]);
    });

    it('answers null while the doctor has no signature', async () => {
      const profileId = await profileIdOf('a-unsigned@example.com');
      expect(
        (
          await getSignature(profileId, as(a, 'a-unsigned@example.com')).expect(
            200,
          )
        ).body,
      ).toEqual({ data: null });
    });

    it('refuses a wrong password, a bad image and a missing field, and stores nothing', async () => {
      await setPasswords(owner, ['a-doctor@example.com']);
      const profileId = await profileIdOf('a-doctor@example.com');
      const cases: [object, Record<string, string[]>][] = [
        [
          {
            imageBase64: SIGNATURE_BASE64,
            currentPassword: 'wrong-password-1',
          },
          { currentPassword: ['PASSWORD_INCORRECT'] },
        ],
        [
          { imageBase64: 'not base64!', currentPassword: TEST_PASSWORD },
          { imageBase64: ['INVALID_FORMAT'] },
        ],
        [
          {
            imageBase64: createSampleSignaturePng({
              widthPx: 50,
              heightPx: 20,
            }).toString('base64'),
            currentPassword: TEST_PASSWORD,
          },
          { imageBase64: ['OUT_OF_RANGE'] },
        ],
        [
          { imageBase64: SIGNATURE_BASE64 },
          {
            currentPassword: expect.arrayContaining(['INVALID_TYPE']) as never,
          },
        ],
      ];
      for (const [body, expected] of cases) {
        const res = await putSignature(profileId, body).expect(400);
        expect(fieldCodes(res.body), JSON.stringify(expected)).toEqual(
          expected,
        );
      }
      expect(await owner.practitionerSignature.count()).toBe(3);
      expect(await auditRows('practitioner.signature_uploaded')).toHaveLength(
        0,
      );
    });

    it('allows five uploads per user every 15 minutes', async () => {
      const profileId = await profileIdOf('a-doctor@example.com');
      for (let attempt = 0; attempt < 5; attempt++) {
        await putSignature(profileId, {
          imageBase64: SIGNATURE_BASE64,
          currentPassword: 'wrong-password-1',
        }).expect(400);
      }
      const limited = await putSignature(profileId, {
        imageBase64: SIGNATURE_BASE64,
        currentPassword: 'wrong-password-1',
      });
      expectError(limited, 429, 'RATE_LIMITED');
      expect(limited.headers['retry-after']).toBeDefined();
    });

    it('nobody else sees or stores a doctor’s signature; a manager may only remove it', async () => {
      await setPasswords(owner, ['a-doctor2@example.com']);
      const profileId = await profileIdOf('a-doctor@example.com');
      const asDoctor2 = as(a, 'a-doctor2@example.com');
      expectError(
        await getSignature(profileId, asDoctor2),
        403,
        'NOT_PROFILE_OWNER',
      );
      expectError(
        await putSignature(
          profileId,
          { imageBase64: SIGNATURE_BASE64, currentPassword: TEST_PASSWORD },
          asDoctor2,
        ),
        403,
        'NOT_PROFILE_OWNER',
      );
      expectError(
        await removeSignature(profileId, asDoctor2),
        403,
        'NOT_PROFILE_OWNER',
      );
      for (const email of [
        'a-admin@example.com',
        'a-owner@example.com',
        'a-nurse@example.com',
        'a-recep@example.com',
      ]) {
        expectError(
          await getSignature(profileId, as(a, email)),
          403,
          'FORBIDDEN',
        );
        expectError(
          await putSignature(
            profileId,
            { imageBase64: SIGNATURE_BASE64, currentPassword: TEST_PASSWORD },
            as(a, email),
          ),
          403,
          'FORBIDDEN',
        );
      }
      for (const email of ['a-nurse@example.com', 'a-recep@example.com']) {
        expectError(
          await removeSignature(profileId, as(a, email)),
          403,
          'NOT_PROFILE_OWNER',
        );
      }
      expect(
        (
          await removeSignature(profileId, as(a, 'a-admin@example.com')).expect(
            200,
          )
        ).body,
      ).toEqual({ data: null });
      expect(await activeSignatures(profileId)).toHaveLength(0);
      expect(await auditRows('practitioner.signature_removed')).toEqual([
        expect.objectContaining({
          entityType: 'practitioner_profile',
          entityId: profileId,
          actorMembershipId: member('a-admin@example.com'),
          changedFields: ['signature'],
        }),
      ]);
      expectError(await removeSignature(profileId), 404, 'NOT_FOUND');
      expectError(await getSignature(MISSING), 404, 'NOT_FOUND');
      expectError(
        await getSignature(await profileIdOf('b-doctor@example.com', b)),
        404,
        'NOT_FOUND',
      );
    });

    it('the doctor removes their own signature; an inactive profile cannot store one', async () => {
      await setPasswords(owner, ['a-doctor@example.com']);
      const profileId = await profileIdOf('a-doctor@example.com');
      await removeSignature(profileId).expect(200);
      expect((await getSignature(profileId).expect(200)).body).toEqual({
        data: null,
      });
      await owner.practitionerProfile.update({
        where: { id: profileId },
        data: { isActive: false },
      });
      expectError(
        await putSignature(profileId, {
          imageBase64: SIGNATURE_BASE64,
          currentPassword: TEST_PASSWORD,
        }),
        422,
        'NOT_A_PRACTITIONER',
      );
    });

    it('the template says whether a signature is stored, to anyone who may manage it', async () => {
      const unsignedProfileId = await profileIdOf('a-unsigned@example.com');
      expect(
        (
          await getTemplate(
            unsignedProfileId,
            as(a, 'a-admin@example.com'),
          ).expect(200)
        ).body.data.hasActiveSignature,
      ).toBe(false);
    });

    it('signing a prescription without a stored signature is refused unless the template asks for a wet signature', async () => {
      const token = as(a, 'a-unsigned@example.com');
      const profileId = await profileIdOf('a-unsigned@example.com');
      const draft = await draftFor({
        doctorEmail: 'a-unsigned@example.com',
        token,
      });
      const saved = await prescribed(draft.id, { items: [PARACETAMOL] }, token);
      expectError(
        await sign(draft.id, saved.version, token),
        422,
        'SIGNATURE_MISSING',
      );
      expect(
        (await getEncounter(draft.id, token).expect(200)).body.data,
      ).toMatchObject({ status: 'draft', version: saved.version });

      await putTemplate(
        profileId,
        { ...TEMPLATE, embedSignature: false, version: 0 },
        token,
      ).expect(200);
      await sign(draft.id, saved.version, token).expect(200);
      expect(await storedPrescription(draft.id)).toMatchObject({
        prescriptionNumber: 'RX-000001',
        signatureId: null,
      });
      expect(
        (await printPrescription(draft.id, token).expect(200)).body.data.footer,
      ).toMatchObject({ signature: null, signatureLine: 'wet' });
    });

    it('issues with the signature active at signing; removing it later changes nothing', async () => {
      const profileId = await profileIdOf('a-doctor@example.com');
      const [activeSignature] = await activeSignatures(profileId);
      const draft = await draftFor();
      const saved = await prescribed(draft.id);
      // A draft's printout never carries the signature, even though one is stored.
      expect(
        (await printPrescription(draft.id).expect(200)).body.data.footer,
      ).toMatchObject({ signature: null, signatureLine: 'none' });
      await sign(draft.id, saved.version).expect(200);
      expect(await storedPrescription(draft.id)).toMatchObject({
        signatureId: activeSignature!.id,
      });
      const issued = (await printPrescription(draft.id).expect(200)).body.data;
      expect(issued.footer).toMatchObject({
        signature: FIXTURE_SIGNATURE,
        signatureLine: 'embedded',
      });
      await removeSignature(profileId, as(a, 'a-admin@example.com')).expect(
        200,
      );
      expect((await printPrescription(draft.id).expect(200)).body.data).toEqual(
        issued,
      );
    });

    it('keeps the image and the password out of the logs, and is never cached', async () => {
      await setPasswords(owner, ['a-doctor@example.com']);
      const profileId = await profileIdOf('a-doctor@example.com');
      const capture = captureOutput();
      let responses;
      try {
        responses = [
          await putSignature(profileId, {
            imageBase64: SIGNATURE_BASE64,
            currentPassword: TEST_PASSWORD,
          }).expect(200),
          await putSignature(profileId, {
            imageBase64: SIGNATURE_BASE64,
            currentPassword: 'PASSWORD-MARKER-1',
          }).expect(400),
          await getSignature(profileId).expect(200),
          await removeSignature(profileId).expect(200),
        ];
      } finally {
        capture.restore();
      }
      expect(capture.text()).toContain('request completed');
      expect(capture.text()).not.toContain(SIGNATURE_BASE64.slice(0, 200));
      expect(capture.text()).not.toMatch(/PASSWORD-MARKER|iVBORw0KGgo/);
      expect(capture.text()).not.toContain(TEST_PASSWORD);
      for (const res of responses) {
        expect(res.headers['cache-control']).toBe('no-store');
      }
      const everyAuditRow = JSON.stringify(await owner.auditLog.findMany());
      expect(everyAuditRow).not.toMatch(/iVBORw0KGgo|PASSWORD-MARKER/);
    });
  });

  describe('isolation', () => {
    it('another clinic’s consultation is NOT_FOUND and stays unchanged', async () => {
      const tokenB = asDoctorB();
      const draftB = await draftFor({
        clinic: b,
        doctorEmail: 'b-doctor@example.com',
        token: tokenB,
      });
      const savedB = await prescribed(
        draftB.id,
        { items: [PARACETAMOL] },
        tokenB,
      );
      const before = await storedPrescription(draftB.id);
      expectError(
        await putPrescription(draftB.id, { items: [AMOXICILLIN] }),
        404,
        'NOT_FOUND',
      );
      expectError(await removePrescription(draftB.id), 404, 'NOT_FOUND');
      expect(await storedPrescription(draftB.id)).toEqual(before);
      expect(
        (await getEncounter(draftB.id, tokenB).expect(200)).body.data,
      ).toMatchObject({ version: savedB.version });
    });
  });
});
