import { ICD10_CODE_PATTERN, toDottedIcd10Code } from './icd10-code.js';

export interface Icd10CodeEntry {
  /** With its dot: `J06.9`. */
  code: string;
  description: string;
  /** `false` for a heading that has more specific codes below it. */
  isComplete: boolean;
}

/**
 * One line of the CDC's `icd10cm-order-YYYY.txt` (fixed columns, described in
 * its `icd10OrderFiles.pdf`): a five-digit order number, the code without its
 * dot (padded to seven), `0` for a heading or `1` for a complete code, the
 * short description (padded to sixty), then the long description.
 */
const ORDER_FILE_LINE =
  /^(\d{5}) ([A-Z0-9]{3,7}) {0,4} ([01]) .{60} (\S.*?)\s*$/;

/**
 * Reads the CDC's ICD-10-CM order file into codes with their long
 * descriptions. Throws, naming the line, on anything it does not recognise,
 * so a wrong file is never half loaded.
 */
export function parseIcd10OrderFile(fileText: string): Icd10CodeEntry[] {
  const entries: Icd10CodeEntry[] = [];
  const seenCodes = new Set<string>();
  fileText.split(/\r?\n/).forEach((line, lineIndex) => {
    if (line.trim() === '') return;
    const lineNumber = lineIndex + 1;
    const lineMatch = ORDER_FILE_LINE.exec(line);
    const code = lineMatch ? toDottedIcd10Code(lineMatch[2]!) : '';
    if (!lineMatch || !ICD10_CODE_PATTERN.test(code)) {
      throw new Error(
        `ICD-10-CM order file, line ${lineNumber}: not in the expected layout.`,
      );
    }
    if (seenCodes.has(code)) {
      throw new Error(
        `ICD-10-CM order file, line ${lineNumber}: ${code} is listed twice.`,
      );
    }
    seenCodes.add(code);
    entries.push({
      code,
      description: lineMatch[4]!,
      isComplete: lineMatch[3] === '1',
    });
  });
  if (entries.length === 0) {
    throw new Error('ICD-10-CM order file: no codes found.');
  }
  return entries;
}
