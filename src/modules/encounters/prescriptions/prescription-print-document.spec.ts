import { buildPrescriptionPrintDocument } from './prescription-print-document.js';
import type { PrescriptionDetailsColumns } from './prescription-snapshot.js';

const DETAILS: PrescriptionDetailsColumns = {
  prescriberName: 'Dra. Ana Cruz, MD',
  prescriberSpecialization: 'Pediatrics',
  prescriberPrcLicenseNumber: '0123456',
  prescriberPtrNumber: 'PTR-99',
  prescriberHeaderLines: ['Diplomate, Philippine Pediatric Society'],
  prescriberFooterNote: 'Bring this on your next visit.',
  paperSize: 'a5',
  clinicHoursLines: ['Mon–Fri 9:00 AM–12:00 PM'],
  clinicName: 'Sunrise Clinic',
  branchName: 'Main',
  branchAddress: '12 Rizal St., Quezon City',
  clinicContactPhone: '+639171234567',
  clinicContactEmail: 'hello@sunrise.test',
  patientFullName: 'Juana Dela Cruz',
  patientSex: 'female',
  patientBirthDate: new Date('1990-05-17T00:00:00Z'),
  patientAgeYears: 36,
  patientAddress: '5 Mabini St., Pasig',
};
const ITEM = {
  position: 1,
  genericName: 'Amoxicillin',
  brandName: 'Amoxil',
  strength: '500 mg',
  dosageForm: 'capsule',
  quantity: '#21',
  instructions: 'One capsule three times a day',
  duration: '7 days',
};

describe('buildPrescriptionPrintDocument (plans/04-prescriptions §5.4)', () => {
  it('lays out an issued prescription with its number and a line for the doctor to sign (5.5b)', () => {
    expect(
      buildPrescriptionPrintDocument({
        kind: 'issued',
        details: DETAILS,
        prescriptionNumber: 'RX-000007',
        issuedAt: new Date('2026-12-07T01:00:00Z'),
        printDate: '2026-12-07',
        items: [ITEM],
        notes: 'Return after 7 days',
      }),
    ).toEqual({
      isDraft: false,
      isSpecimen: false,
      paperSize: 'a5',
      prescriptionNumber: 'RX-000007',
      issuedAt: '2026-12-07T01:00:00.000Z',
      header: {
        clinicName: 'Sunrise Clinic',
        branchName: 'Main',
        branchAddress: '12 Rizal St., Quezon City',
        contactPhone: '+639171234567',
        contactEmail: 'hello@sunrise.test',
        prescriberName: 'Dra. Ana Cruz, MD',
        specialization: 'Pediatrics',
        headerLines: ['Diplomate, Philippine Pediatric Society'],
        clinicHoursLines: ['Mon–Fri 9:00 AM–12:00 PM'],
      },
      patient: {
        fullName: 'Juana Dela Cruz',
        ageYears: 36,
        sex: 'female',
        address: '5 Mabini St., Pasig',
        date: '2026-12-07',
      },
      items: [ITEM],
      notes: 'Return after 7 days',
      footer: {
        prescriberName: 'Dra. Ana Cruz, MD',
        prcLicenseNumber: '0123456',
        ptrNumber: 'PTR-99',
        footerNote: 'Bring this on your next visit.',
        signature: null,
        signatureLine: 'wet',
      },
    });
  });

  it('a draft has no number, no issue time and no signature line', () => {
    const document = buildPrescriptionPrintDocument({
      kind: 'draft',
      details: DETAILS,
      prescriptionNumber: null,
      issuedAt: null,
      printDate: '2026-12-08',
      items: [ITEM],
      notes: null,
    });
    expect(document).toMatchObject({
      isDraft: true,
      isSpecimen: false,
      prescriptionNumber: null,
      issuedAt: null,
      patient: { date: '2026-12-08' },
      footer: { signature: null, signatureLine: 'none' },
    });
  });

  it('a specimen (the template preview) is marked as such and carries no signature line', () => {
    expect(
      buildPrescriptionPrintDocument({
        kind: 'specimen',
        details: DETAILS,
        prescriptionNumber: null,
        issuedAt: null,
        printDate: '2026-12-08',
        items: [ITEM],
        notes: null,
      }),
    ).toMatchObject({
      isDraft: false,
      isSpecimen: true,
      footer: { signature: null, signatureLine: 'none' },
    });
  });

  it('a prescription issued before templates existed prints on half-letter paper', () => {
    expect(
      buildPrescriptionPrintDocument({
        kind: 'issued',
        details: { ...DETAILS, paperSize: null },
        prescriptionNumber: 'RX-000001',
        issuedAt: new Date('2026-12-01T01:00:00Z'),
        printDate: '2026-12-01',
        items: [ITEM],
        notes: null,
      }).paperSize,
    ).toBe('half_letter');
  });
});
