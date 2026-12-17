import { getDocument, OPS } from 'pdfjs-dist/legacy/build/pdf.mjs';

export interface ReadPdfPage {
  widthPt: number;
  heightPt: number;
  /** The page's text runs in drawing order, joined by single spaces. */
  text: string;
  imageCount: number;
}

export interface ReadPdf {
  title: string | null;
  pages: ReadPdfPage[];
  /** Every page's text, in order. */
  text: string;
}

const IMAGE_OPERATORS = new Set<number>([
  OPS.paintImageXObject,
  OPS.paintInlineImageXObject,
]);

/** Reads a PDF back for assertions: page sizes, text and images (tests only). */
export async function readPdf(pdfBytes: Uint8Array): Promise<ReadPdf> {
  const loadingTask = getDocument({
    data: new Uint8Array(pdfBytes),
    useSystemFonts: false,
  });
  const pdf = await loadingTask.promise;
  try {
    const pages: ReadPdfPage[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
      const page = await pdf.getPage(pageNumber);
      const viewport = page.getViewport({ scale: 1 });
      const textContent = await page.getTextContent();
      const textRuns = textContent.items.flatMap((textItem) =>
        'str' in textItem ? [textItem.str] : [],
      );
      const operatorList = await page.getOperatorList();
      pages.push({
        widthPt: viewport.width,
        heightPt: viewport.height,
        text: textRuns.join(' ').replace(/\s+/g, ' ').trim(),
        imageCount: operatorList.fnArray.filter((operator) =>
          IMAGE_OPERATORS.has(operator),
        ).length,
      });
    }
    const { info } = (await pdf.getMetadata()) as {
      info: { Title?: string };
    };
    return {
      title: info.Title ?? null,
      pages,
      text: pages.map((page) => page.text).join(' '),
    };
  } finally {
    await loadingTask.destroy();
  }
}
