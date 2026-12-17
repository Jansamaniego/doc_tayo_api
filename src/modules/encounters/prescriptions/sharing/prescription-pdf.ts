import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import PDFDocument from 'pdfkit';
import QRCode from 'qrcode';
import type { PrescriptionPaperSize } from '../../../../generated/prisma/client.js';
import type { PrescriptionPrintDocument } from '../prescription-print-document.js';
import { formatPrintDate } from './print-date.js';

/** Page sizes in PDF points (1/72 inch). */
const PAGE_SIZE_POINTS: Record<PrescriptionPaperSize, [number, number]> = {
  half_letter: [396, 612],
  a5: [419.53, 595.28],
  letter: [612, 792],
  a4: [595.28, 841.89],
};
/** Sizes below are for a half-letter page and grow with wider paper. */
const HALF_LETTER_WIDTH_POINTS = 396;
const MARGIN_POINTS = 28;
const FONT_SIZE_POINTS = {
  prescriberName: 12,
  clinicName: 10,
  body: 8.5,
  small: 7.5,
  rxSymbol: 20,
};
const SIGNATURE_MAX_HEIGHT_POINTS = 40;
const WET_SIGNATURE_SPACE_POINTS = 30;
/** The verification QR's side (5.5d-3); large enough for a phone camera on half-letter paper. */
const QR_SIZE_POINTS = 56;

const REGULAR_FONT = 'NotoSans';
const BOLD_FONT = 'NotoSans-Bold';
const FONT_FILES = {
  [REGULAR_FONT]: 'NotoSans-Regular.ttf',
  [BOLD_FONT]: 'NotoSans-Bold.ttf',
};
const SEX_LABELS = { female: 'Female', male: 'Male', unknown: null };

let loadedFontBytes: Record<string, Buffer> | undefined;
/** Read once: the fonts sit beside this file in `src` and, copied by the build, in `dist`. */
function loadFontBytes(): Record<string, Buffer> {
  loadedFontBytes ??= Object.fromEntries(
    Object.entries(FONT_FILES).map(([fontName, fileName]) => [
      fontName,
      readFileSync(
        fileURLToPath(new URL(`./fonts/${fileName}`, import.meta.url)),
      ),
    ]),
  );
  return loadedFontBytes;
}

function joinPresent(parts: (string | null)[], separator = ' · '): string {
  return parts.filter((part): part is string => Boolean(part)).join(separator);
}

/**
 * An issued prescription as a PDF (plans/04-prescription-sharing §7): the
 * print document's areas in the same order as the printed page, on its paper
 * size, with the doctor's stored signature when it was issued with one. Pure:
 * the same document always gives the same pages. A draft or a specimen is
 * refused, because a PDF travels without its "draft" context (S3).
 */
export async function renderPrescriptionPdf(
  printDocument: PrescriptionPrintDocument,
): Promise<Buffer> {
  if (
    printDocument.isDraft ||
    printDocument.isSpecimen ||
    printDocument.prescriptionNumber === null
  ) {
    throw new Error('Only an issued prescription is rendered as a PDF.');
  }
  const { header, patient, items, notes, footer } = printDocument;
  const [pageWidth, pageHeight] = PAGE_SIZE_POINTS[printDocument.paperSize];
  const scale = pageWidth / HALF_LETTER_WIDTH_POINTS;
  const margin = MARGIN_POINTS * scale;
  const fontSize = (size: keyof typeof FONT_SIZE_POINTS) =>
    FONT_SIZE_POINTS[size] * scale;

  const pdf = new PDFDocument({
    size: [pageWidth, pageHeight],
    margins: { top: margin, bottom: margin, left: margin, right: margin },
    info: {
      Title: `Prescription ${printDocument.prescriptionNumber} – ${header.clinicName}`,
      Creator: 'DocTayo',
      CreationDate: new Date(printDocument.issuedAt!),
    },
  });
  const pdfChunks: Buffer[] = [];
  pdf.on('data', (chunk: Buffer) => pdfChunks.push(chunk));
  const pdfFinished = new Promise<Buffer>((resolve, reject) => {
    pdf.on('end', () => resolve(Buffer.concat(pdfChunks)));
    pdf.on('error', reject);
  });
  for (const [fontName, fontBytes] of Object.entries(loadFontBytes())) {
    pdf.registerFont(fontName, fontBytes);
  }

  const contentWidth = pageWidth - 2 * margin;
  const pageBottom = pageHeight - margin;
  const writeLine = (
    text: string,
    {
      size = 'body',
      isBold = false,
      align = 'left',
    }: {
      size?: keyof typeof FONT_SIZE_POINTS;
      isBold?: boolean;
      align?: 'left' | 'center' | 'right';
    } = {},
  ) => {
    pdf
      .font(isBold ? BOLD_FONT : REGULAR_FONT)
      .fontSize(fontSize(size))
      .text(text, margin, pdf.y, { width: contentWidth, align });
  };
  const drawRule = () => {
    pdf.moveDown(0.4);
    pdf
      .moveTo(margin, pdf.y)
      .lineTo(pageWidth - margin, pdf.y)
      .lineWidth(0.5)
      .stroke();
    pdf.moveDown(0.4);
  };

  // Header: the doctor, then the clinic and branch where it was issued.
  writeLine(header.prescriberName, {
    size: 'prescriberName',
    isBold: true,
    align: 'center',
  });
  if (header.specialization)
    writeLine(header.specialization, { align: 'center' });
  for (const headerLine of header.headerLines) {
    writeLine(headerLine, { size: 'small', align: 'center' });
  }
  pdf.moveDown(0.3);
  writeLine(header.clinicName, {
    size: 'clinicName',
    isBold: true,
    align: 'center',
  });
  writeLine(header.branchName, { size: 'small', align: 'center' });
  if (header.branchAddress) {
    writeLine(header.branchAddress, { size: 'small', align: 'center' });
  }
  const contactLine = joinPresent([header.contactPhone, header.contactEmail]);
  if (contactLine) writeLine(contactLine, { size: 'small', align: 'center' });
  for (const clinicHoursLine of header.clinicHoursLines) {
    writeLine(clinicHoursLine, { size: 'small', align: 'center' });
  }
  drawRule();

  // The number, the date and the patient.
  const numberAndDateTop = pdf.y;
  writeLine(`No. ${printDocument.prescriptionNumber}`, { isBold: true });
  pdf.y = numberAndDateTop;
  writeLine(`Date: ${formatPrintDate(patient.date)}`, { align: 'right' });
  writeLine(`Name: ${patient.fullName}`);
  const ageYearsText =
    patient.ageYears === null ? null : `Age: ${patient.ageYears} years`;
  const sexLabel = SEX_LABELS[patient.sex];
  const ageAndSexLine = joinPresent([
    ageYearsText,
    sexLabel ? `Sex: ${sexLabel}` : null,
  ]);
  if (ageAndSexLine) writeLine(ageAndSexLine);
  if (patient.address) writeLine(`Address: ${patient.address}`);
  drawRule();

  // Rx, then the items in order: the generic name above the brand.
  writeLine('Rx', { size: 'rxSymbol', isBold: true });
  pdf.moveDown(0.2);
  for (const item of items) {
    writeLine(`${item.position}. ${item.genericName}`, { isBold: true });
    if (item.brandName) writeLine(`(${item.brandName})`);
    const strengthFormAndQuantity = joinPresent([
      item.strength,
      item.dosageForm,
      item.quantity,
    ]);
    if (strengthFormAndQuantity) writeLine(strengthFormAndQuantity);
    writeLine(`Sig: ${joinPresent([item.instructions, item.duration])}`);
    pdf.moveDown(0.4);
  }
  if (notes) {
    pdf.moveDown(0.2);
    writeLine(notes);
  }

  // The footer sits at the bottom of the last page: on a new page when the items leave no room.
  const signatureBlockWidth = contentWidth / 2;
  const signatureBlockLeft = pageWidth - margin - signatureBlockWidth;
  const lineHeight = (size: keyof typeof FONT_SIZE_POINTS) =>
    pdf.font(REGULAR_FONT).fontSize(fontSize(size)).currentLineHeight(true);
  const footerNoteHeight = footer.footerNote
    ? pdf
        .font(REGULAR_FONT)
        .fontSize(fontSize('small'))
        .heightOfString(footer.footerNote, { width: contentWidth }) +
      lineHeight('small')
    : 0;
  const signatureSpaceHeight =
    footer.signatureLine === 'embedded' && footer.signature
      ? SIGNATURE_MAX_HEIGHT_POINTS * scale
      : WET_SIGNATURE_SPACE_POINTS * scale;
  const prescriberLineCount = [
    footer.prescriberName,
    footer.prcLicenseNumber,
    footer.ptrNumber,
  ].filter(Boolean).length;
  const signatureColumnHeight =
    signatureSpaceHeight + lineHeight('body') * prescriberLineCount;
  // The QR column: the code, then "Scan to verify" and the site (never the token).
  const qrSize = QR_SIZE_POINTS * scale;
  const qrColumnHeight = printDocument.verificationUrl
    ? qrSize + lineHeight('small') * 2
    : 0;
  const footerHeight =
    footerNoteHeight +
    Math.max(signatureColumnHeight, qrColumnHeight) +
    lineHeight('small');
  if (pdf.y + footerHeight > pageBottom) pdf.addPage();
  pdf.y = pageBottom - footerHeight;

  if (footer.footerNote) {
    writeLine(footer.footerNote, { size: 'small' });
    pdf.moveDown(0.5);
  }
  const signatureTop = pdf.y;
  if (printDocument.verificationUrl) {
    const qrBytes = await QRCode.toBuffer(printDocument.verificationUrl, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 256,
    });
    pdf.image(qrBytes, margin, signatureTop, { width: qrSize, height: qrSize });
    const qrCaptionWidth = signatureBlockLeft - margin - 4 * scale;
    pdf
      .font(REGULAR_FONT)
      .fontSize(fontSize('small'))
      .text('Scan to verify', margin, signatureTop + qrSize, {
        width: qrCaptionWidth,
      })
      .text(new URL(printDocument.verificationUrl).host, {
        width: qrCaptionWidth,
      });
  }
  if (footer.signatureLine === 'embedded' && footer.signature) {
    const signatureBytes = Buffer.from(
      footer.signature.imageDataUrl.slice(
        footer.signature.imageDataUrl.indexOf(',') + 1,
      ),
      'base64',
    );
    pdf.image(signatureBytes, signatureBlockLeft, signatureTop, {
      fit: [signatureBlockWidth, signatureSpaceHeight],
      align: 'center',
      valign: 'bottom',
    });
  }
  const signatureLineY = signatureTop + signatureSpaceHeight;
  pdf
    .moveTo(signatureBlockLeft, signatureLineY)
    .lineTo(pageWidth - margin, signatureLineY)
    .lineWidth(0.5)
    .stroke();
  const writeSignatureBlockLine = (text: string, isBold = false) => {
    pdf
      .font(isBold ? BOLD_FONT : REGULAR_FONT)
      .fontSize(fontSize('body'))
      .text(text, signatureBlockLeft, pdf.y, {
        width: signatureBlockWidth,
        align: 'center',
      });
  };
  pdf.y = signatureLineY + 2 * scale;
  writeSignatureBlockLine(footer.prescriberName, true);
  if (footer.prcLicenseNumber) {
    writeSignatureBlockLine(`PRC No. ${footer.prcLicenseNumber}`);
  }
  if (footer.ptrNumber) writeSignatureBlockLine(`PTR No. ${footer.ptrNumber}`);

  pdf.end();
  return pdfFinished;
}
