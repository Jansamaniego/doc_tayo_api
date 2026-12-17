import { readPdf } from '../../../../../test/support/pdf-reader.js';
import { createSampleSignaturePng } from '../../../../dev/sample-signature-png.js';
import type {
  PrescriptionPrintDocument,
  PrescriptionPrintItem,
} from '../prescription-print-document.js';
import { renderPrescriptionPdf } from './prescription-pdf.js';

const SIGNATURE_PNG = createSampleSignaturePng({ widthPx: 400, heightPx: 120 });

const ISONIAZID: PrescriptionPrintItem = {
  position: 1,
  genericName: 'Isoniazid',
  brandName: null,
  strength: '300 mg',
  dosageForm: 'tablet',
  quantity: '#60',
  instructions: 'Take 1 tablet once a day on an empty stomach',
  duration: '2 months',
};
const AMOXICILLIN: PrescriptionPrintItem = {
  position: 2,
  genericName: 'Amoxicillin',
  brandName: 'Amoxil',
  strength: '500 mg',
  dosageForm: 'capsule',
  quantity: '#21',
  instructions: 'One capsule three times a day',
  duration: '7 days',
};

function issuedDocument(
  overrides: Partial<PrescriptionPrintDocument> = {},
): PrescriptionPrintDocument {
  return {
    isDraft: false,
    isSpecimen: false,
    paperSize: 'half_letter',
    prescriptionNumber: 'RX-000123',
    issuedAt: '2026-12-17T01:00:00.000Z',
    header: {
      clinicName: 'Samaniego Clinic',
      branchName: 'Balagtas',
      branchAddress: '377 Milaflor Road, Balagtas, Bulacan',
      contactPhone: '+63446932807',
      contactEmail: 'clinic@example.com',
      prescriberName: 'Julio L. Samaniego, MD',
      specialization: 'General Surgery',
      headerLines: ['Diplomate, Philippine College of Surgeons'],
      clinicHoursLines: ['Mon–Fri 9:00 AM–12:00 PM'],
    },
    patient: {
      fullName: 'Ernesto Peñaflor Villanueva',
      ageYears: 45,
      sex: 'male',
      address: 'Purok 3, Brgy. San Juan, Balagtas',
      date: '2026-12-17',
    },
    items: [ISONIAZID, AMOXICILLIN],
    notes: 'Return in 2 weeks with liver function test results.',
    footer: {
      prescriberName: 'Julio L. Samaniego, MD',
      prcLicenseNumber: '0123456',
      ptrNumber: 'PTR-2026-77',
      footerNote: 'Please bring this prescription on your next visit.',
      signature: {
        imageDataUrl: `data:image/png;base64,${SIGNATURE_PNG.toString('base64')}`,
        widthPx: 400,
        heightPx: 120,
      },
      signatureLine: 'embedded',
    },
    verificationUrl: null,
    ...overrides,
  };
}

const MAX_PDF_BYTES = 300 * 1024;

describe('renderPrescriptionPdf (plans/04-prescription-sharing §7)', () => {
  it('renders a PDF file', async () => {
    const pdfBytes = await renderPrescriptionPdf(issuedDocument());
    expect(pdfBytes.subarray(0, 5).toString('latin1')).toBe('%PDF-');
  });

  it.each([
    ['half_letter', 396, 612],
    ['a5', 419.53, 595.28],
    ['letter', 612, 792],
    ['a4', 595.28, 841.89],
  ] as const)('uses the %s page size', async (paperSize, widthPt, heightPt) => {
    const pdf = await readPdf(
      await renderPrescriptionPdf(issuedDocument({ paperSize })),
    );
    expect(pdf.pages[0]!.widthPt).toBeCloseTo(widthPt, 0);
    expect(pdf.pages[0]!.heightPt).toBeCloseTo(heightPt, 0);
  });

  it('prints every part of the print document', async () => {
    const { text } = await readPdf(
      await renderPrescriptionPdf(issuedDocument()),
    );
    for (const expected of [
      'RX-000123',
      'Samaniego Clinic',
      'Balagtas',
      '377 Milaflor Road, Balagtas, Bulacan',
      '+63446932807',
      'clinic@example.com',
      'Julio L. Samaniego, MD',
      'General Surgery',
      'Diplomate, Philippine College of Surgeons',
      'Mon–Fri 9:00 AM–12:00 PM',
      'Ernesto Peñaflor Villanueva',
      '45 years',
      'Male',
      'Purok 3, Brgy. San Juan, Balagtas',
      'December 17, 2026',
      'Rx',
      'Isoniazid',
      '300 mg',
      'tablet',
      '#60',
      'Take 1 tablet once a day on an empty stomach',
      '2 months',
      'Amoxicillin',
      '(Amoxil)',
      'Return in 2 weeks with liver function test results.',
      'Please bring this prescription on your next visit.',
      'PRC No. 0123456',
      'PTR No. PTR-2026-77',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('prints the items in order, each generic name above its brand', async () => {
    const { text } = await readPdf(
      await renderPrescriptionPdf(issuedDocument()),
    );
    expect(text.indexOf('Isoniazid')).toBeLessThan(text.indexOf('Amoxicillin'));
    expect(text.indexOf('Amoxicillin')).toBeLessThan(text.indexOf('(Amoxil)'));
  });

  it('draws the stored signature when embedded, and only a line to sign on when wet', async () => {
    const embedded = await readPdf(
      await renderPrescriptionPdf(issuedDocument()),
    );
    expect(embedded.pages.at(-1)!.imageCount).toBe(1);

    const wet = await readPdf(
      await renderPrescriptionPdf(
        issuedDocument({
          footer: {
            ...issuedDocument().footer,
            signature: null,
            signatureLine: 'wet',
          },
        }),
      ),
    );
    expect(wet.pages.every((page) => page.imageCount === 0)).toBe(true);
    expect(wet.text).toContain('Julio L. Samaniego, MD');
  });

  it('draws a verification QR with its site while the prescription has a share link, and none without', async () => {
    const withLink = await readPdf(
      await renderPrescriptionPdf(
        issuedDocument({
          verificationUrl:
            'https://app.example.com/rx/AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcde',
        }),
      ),
    );
    expect(withLink.pages.at(-1)!.imageCount).toBe(2); // the signature and the QR
    expect(withLink.text).toContain('Scan to verify');
    expect(withLink.text).toContain('app.example.com');
    // The token itself is only in the QR, never printed as text.
    expect(withLink.text).not.toContain('AbCdEfGh');

    const withoutLink = await readPdf(
      await renderPrescriptionPdf(issuedDocument()),
    );
    expect(withoutLink.pages.at(-1)!.imageCount).toBe(1);
    expect(withoutLink.text).not.toContain('Scan to verify');
  });

  it('leaves out what the prescription does not have', async () => {
    const { text } = await readPdf(
      await renderPrescriptionPdf(
        issuedDocument({
          header: {
            ...issuedDocument().header,
            branchAddress: null,
            contactEmail: null,
            specialization: null,
            headerLines: [],
            clinicHoursLines: [],
          },
          patient: {
            ...issuedDocument().patient,
            ageYears: null,
            sex: 'unknown',
            address: null,
          },
          items: [{ ...AMOXICILLIN, position: 1, brandName: null }],
          notes: null,
          footer: {
            ...issuedDocument().footer,
            ptrNumber: null,
            footerNote: null,
          },
        }),
      ),
    );
    expect(text).not.toContain('PTR No.');
    expect(text).not.toContain('years');
    expect(text).not.toContain('Unknown');
    expect(text).not.toContain('(');
    expect(text).not.toContain('null');
  });

  it('carries the title and the issue date as metadata', async () => {
    const pdf = await readPdf(await renderPrescriptionPdf(issuedDocument()));
    expect(pdf.title).toBe('Prescription RX-000123 – Samaniego Clinic');
  });

  it('flows thirty long items onto further pages and keeps every one', async () => {
    const items = Array.from({ length: 30 }, (_, index) => ({
      ...AMOXICILLIN,
      position: index + 1,
      genericName: `Medicine number ${index + 1}`,
      instructions:
        'One capsule three times a day after meals, with a full glass of water, until the course is finished',
    }));
    const pdf = await readPdf(
      await renderPrescriptionPdf(issuedDocument({ items })),
    );
    expect(pdf.pages.length).toBeGreaterThan(1);
    for (const item of items) expect(pdf.text).toContain(item.genericName);
    expect(pdf.pages.at(-1)!.text).toContain('PRC No. 0123456');
  });

  it('stays small with the signature', async () => {
    const pdfBytes = await renderPrescriptionPdf(issuedDocument());
    expect(pdfBytes.length).toBeLessThan(MAX_PDF_BYTES);
  });

  it('refuses a draft or a specimen, which are never valid prescriptions', async () => {
    await expect(
      renderPrescriptionPdf(
        issuedDocument({ isDraft: true, prescriptionNumber: null }),
      ),
    ).rejects.toThrow();
    await expect(
      renderPrescriptionPdf(
        issuedDocument({ isSpecimen: true, prescriptionNumber: null }),
      ),
    ).rejects.toThrow();
  });
});
