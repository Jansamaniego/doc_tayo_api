import { DomainError } from '../../../common/errors/domain-error.js';
import type { ErrorCode } from '../../../common/errors/error-codes.js';
import type {
  AppointmentStatus,
  EncounterStatus,
} from '../../../generated/prisma/client.js';
import {
  assertAmendAllowed,
  assertAppointmentCanStartEncounter,
  assertEncounterEditable,
  assertPrescriberDetailsComplete,
  assertSignAllowed,
  resolvePrescriptionSignatureId,
  assertVoidAllowed,
} from './encounter.policy.js';

const ALL_STATUSES: EncounterStatus[] = ['draft', 'finalized', 'voided'];
const APPOINTMENT_STATUSES: AppointmentStatus[] = [
  'scheduled',
  'checked_in',
  'completed',
  'cancelled',
  'no_show',
];
const PRACTITIONER = 'practitioner-membership';
const PATIENT = 'patient';
const BRANCH = 'branch';

const expectCode = (action: () => void, code: ErrorCode) => {
  expect(action).toThrow(DomainError);
  expect(action).toThrow(expect.objectContaining({ code }) as unknown as Error);
};

const sign =
  ({
    status = 'draft',
    assessment = 'Viral URTI',
    diagnosisCount = 0,
    signerMembershipId = PRACTITIONER,
  }: {
    status?: EncounterStatus;
    assessment?: string | null;
    diagnosisCount?: number;
    signerMembershipId?: string;
  }) =>
  () =>
    assertSignAllowed({
      encounter: {
        status,
        practitionerMembershipId: PRACTITIONER,
        assessment,
      },
      diagnosisCount,
      signerMembershipId,
    });

describe('encounter policy (plans/04-encounters §6, §7)', () => {
  it.each(ALL_STATUSES)('edits a %s encounter only while draft', (status) => {
    const action = () => assertEncounterEditable(status);
    if (status === 'draft') expect(action).not.toThrow();
    else expectCode(action, 'RECORD_FINALIZED');
  });

  describe('signing', () => {
    it('allows the practitioner to sign a draft with an assessment', () => {
      expect(sign({})).not.toThrow();
    });

    it('allows a draft with a diagnosis and no assessment', () => {
      expect(sign({ assessment: null, diagnosisCount: 1 })).not.toThrow();
    });

    it.each(['finalized', 'voided'] as const)(
      'refuses a %s encounter with CONFLICT',
      (status) => {
        expectCode(sign({ status }), 'CONFLICT');
      },
    );

    it('refuses anyone but the encounter’s practitioner', () => {
      expectCode(
        sign({ signerMembershipId: 'someone-else' }),
        'NOT_ENCOUNTER_PRACTITIONER',
      );
    });

    it.each([
      ['no assessment', null],
      ['an empty assessment', ''],
      ['an assessment of only spaces', '  \n\t '],
    ])('refuses %s and no diagnosis', (_label, assessment) => {
      expectCode(sign({ assessment }), 'ENCOUNTER_INCOMPLETE');
    });

    it('checks the status before the signer and the signer before completeness', () => {
      expectCode(
        sign({
          status: 'finalized',
          signerMembershipId: 'someone-else',
          assessment: null,
        }),
        'CONFLICT',
      );
      expectCode(
        sign({ signerMembershipId: 'someone-else', assessment: null }),
        'NOT_ENCOUNTER_PRACTITIONER',
      );
    });
  });

  describe('prescriber details for a prescription (plans/04-prescriptions §7.3)', () => {
    it('accepts a profile with a PRC licence number, with or without a PTR number', () => {
      expect(() =>
        assertPrescriberDetailsComplete({
          prcLicenseNumber: '0123456',
          ptrNumber: null,
        }),
      ).not.toThrow();
    });

    it.each([null, '', '   '])(
      'refuses a PRC licence number of %j and names the field',
      (prcLicenseNumber) => {
        const action = () =>
          assertPrescriberDetailsComplete({
            prcLicenseNumber,
            ptrNumber: 'PTR-1',
          });
        expectCode(action, 'PRESCRIBER_DETAILS_MISSING');
        expect(action).toThrow(
          expect.objectContaining({
            options: {
              details: [
                expect.objectContaining({
                  field: 'prcLicenseNumber',
                  code: 'REQUIRED',
                }),
              ],
            },
          }) as unknown as Error,
        );
      },
    );
  });

  describe('the signature on a prescription (plans/04-prescriptions §7.3, P8)', () => {
    it('takes the active signature when the template embeds one', () => {
      expect(
        resolvePrescriptionSignatureId({
          embedSignature: true,
          activeSignatureId: 'signature-1',
        }),
      ).toBe('signature-1');
    });

    it('refuses to sign when the template embeds a signature and none is stored', () => {
      expectCode(
        () =>
          resolvePrescriptionSignatureId({
            embedSignature: true,
            activeSignatureId: null,
          }),
        'SIGNATURE_MISSING',
      );
    });

    it.each(['signature-1', null])(
      'takes none for a wet signature (stored: %s)',
      (activeSignatureId) => {
        expect(
          resolvePrescriptionSignatureId({
            embedSignature: false,
            activeSignatureId,
          }),
        ).toBeNull();
      },
    );
  });

  it.each(ALL_STATUSES)('voids a %s encounter only while draft', (status) => {
    const action = () => assertVoidAllowed(status);
    if (status === 'draft') expect(action).not.toThrow();
    else expectCode(action, 'CONFLICT');
  });

  it.each(ALL_STATUSES)(
    'amends a %s encounter only once finalized',
    (status) => {
      const action = () => assertAmendAllowed(status);
      if (status === 'finalized') expect(action).not.toThrow();
      else expectCode(action, 'CONFLICT');
    },
  );

  describe('starting from an appointment', () => {
    const start =
      ({
        status = 'checked_in',
        patientId = PATIENT,
        branchId = BRANCH,
      }: {
        status?: AppointmentStatus;
        patientId?: string;
        branchId?: string;
      }) =>
      () =>
        assertAppointmentCanStartEncounter({
          appointment: { status, patientId, branchId },
          patientId: PATIENT,
          branchId: BRANCH,
        });

    it.each(APPOINTMENT_STATUSES)('from a %s appointment', (status) => {
      if (status === 'checked_in') expect(start({ status })).not.toThrow();
      else expectCode(start({ status }), 'CONFLICT');
    });

    it('refuses another patient’s appointment', () => {
      expectCode(start({ patientId: 'other' }), 'CONFLICT');
    });

    it('refuses an appointment at another branch', () => {
      expectCode(start({ branchId: 'other' }), 'CONFLICT');
    });
  });
});
