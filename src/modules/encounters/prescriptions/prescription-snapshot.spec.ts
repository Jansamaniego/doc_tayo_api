import {
  buildPrescriptionSnapshot,
  formatPrescriptionNumber,
  type PrescriptionSnapshotSource,
} from './prescription-snapshot.js';

describe('formatPrescriptionNumber (plans/04-prescriptions P5)', () => {
  it.each([
    [1, 'RX-000001'],
    [123, 'RX-000123'],
    [999999, 'RX-999999'],
    [1000000, 'RX-1000000'],
  ])('%i becomes %s', (sequence, expected) => {
    expect(formatPrescriptionNumber(sequence)).toBe(expected);
  });

  it.each([0, -1, 1.5])('refuses %d', (sequence) => {
    expect(() => formatPrescriptionNumber(sequence)).toThrow(RangeError);
  });
});

describe('buildPrescriptionSnapshot (plans/04-prescriptions §4, §7.3)', () => {
  const source = (
    overrides: {
      issuedAt?: string;
      birthDate?: string | null;
      branchTimezone?: string | null;
      patient?: Partial<PrescriptionSnapshotSource['patient']>;
      branch?: Partial<PrescriptionSnapshotSource['branch']>;
      prescriber?: Partial<PrescriptionSnapshotSource['prescriber']>;
    } = {},
  ): PrescriptionSnapshotSource => ({
    prescriptionNumber: 'RX-000007',
    issuedAt: new Date(overrides.issuedAt ?? '2026-12-07T01:00:00Z'),
    prescriber: {
      displayName: 'Dra. Ana Cruz, MD',
      specialization: 'Pediatrics',
      prcLicenseNumber: '0123456',
      ptrNumber: 'PTR-99',
      ...overrides.prescriber,
    },
    branch: {
      name: 'Main',
      addressLine: '12 Rizal St.',
      city: 'Quezon City',
      province: 'Metro Manila',
      timezone:
        overrides.branchTimezone === undefined
          ? null
          : overrides.branchTimezone,
      tenant: {
        name: 'Sunrise Clinic',
        timezone: 'Asia/Manila',
        contactPhone: '+639171234567',
        contactEmail: 'hello@sunrise.test',
      },
      ...overrides.branch,
    },
    patient: {
      firstName: 'Juana',
      middleName: 'Santos',
      lastName: 'Dela Cruz',
      suffix: null,
      sex: 'female',
      birthDate:
        overrides.birthDate === null
          ? null
          : new Date(`${overrides.birthDate ?? '1990-05-17'}T00:00:00Z`),
      addressLine: '5 Mabini St.',
      city: 'Pasig',
      province: null,
      ...overrides.patient,
    },
  });

  it('copies the prescriber, the clinic, the branch and the patient as they are now', () => {
    expect(buildPrescriptionSnapshot(source())).toEqual({
      prescriptionNumber: 'RX-000007',
      issuedAt: new Date('2026-12-07T01:00:00Z'),
      prescriberName: 'Dra. Ana Cruz, MD',
      prescriberSpecialization: 'Pediatrics',
      prescriberPrcLicenseNumber: '0123456',
      prescriberPtrNumber: 'PTR-99',
      clinicName: 'Sunrise Clinic',
      branchName: 'Main',
      branchAddress: '12 Rizal St., Quezon City, Metro Manila',
      clinicContactPhone: '+639171234567',
      clinicContactEmail: 'hello@sunrise.test',
      patientFullName: 'Juana Santos Dela Cruz',
      patientSex: 'female',
      patientBirthDate: new Date('1990-05-17T00:00:00Z'),
      patientAgeYears: 36,
      patientAddress: '5 Mabini St., Pasig',
    });
  });

  it('adds the suffix to the name and leaves out what is missing', () => {
    const snapshot = buildPrescriptionSnapshot(
      source({
        patient: {
          middleName: null,
          suffix: 'Jr.',
          addressLine: null,
          city: null,
        },
        branch: { addressLine: null, city: '  ', province: null },
        prescriber: { specialization: null, ptrNumber: null },
      }),
    );
    expect(snapshot).toMatchObject({
      patientFullName: 'Juana Dela Cruz Jr.',
      patientAddress: null,
      branchAddress: null,
      prescriberSpecialization: null,
      prescriberPtrNumber: null,
    });
  });

  it('has no age without a birth date', () => {
    expect(
      buildPrescriptionSnapshot(source({ birthDate: null })),
    ).toMatchObject({ patientBirthDate: null, patientAgeYears: null });
  });

  describe('age in whole years on the issue date in the branch’s zone', () => {
    it.each([
      // Manila is UTC+8: 16:00 UTC on 16 May is already 17 May there.
      ['birthday today in Manila', '2026-05-16T16:00:00Z', null, 36],
      ['the day before the birthday', '2026-05-16T15:59:59Z', null, 35],
      [
        'the branch’s own zone wins over the clinic’s',
        '2026-05-16T16:00:00Z',
        'UTC',
        35,
      ],
    ])('%s', (_, issuedAt, branchTimezone, expectedAge) => {
      expect(
        buildPrescriptionSnapshot(source({ issuedAt, branchTimezone }))
          .patientAgeYears,
      ).toBe(expectedAge);
    });

    it('someone born on 29 February has their birthday on 1 March in other years', () => {
      const bornOnLeapDay = (issuedAt: string) =>
        buildPrescriptionSnapshot(
          source({ birthDate: '2000-02-29', issuedAt, branchTimezone: 'UTC' }),
        ).patientAgeYears;
      expect(bornOnLeapDay('2026-02-28T12:00:00Z')).toBe(25);
      expect(bornOnLeapDay('2026-03-01T12:00:00Z')).toBe(26);
      expect(bornOnLeapDay('2028-02-29T12:00:00Z')).toBe(28);
    });

    it('a newborn is 0', () => {
      expect(
        buildPrescriptionSnapshot(
          source({ birthDate: '2026-12-01', branchTimezone: 'UTC' }),
        ).patientAgeYears,
      ).toBe(0);
    });
  });
});
