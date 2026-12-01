/**
 * An ICD-10 code as printed, in capitals. Three characters: a letter, then two
 * digits (`J06`), a digit and a letter (`C4A`), or a letter and a digit (`QA0`,
 * ICD-10-CM 2026); then an optional dot and up to four more (`S72.001A`). The
 * `diagnoses` and `icd10_codes` check constraints use the same expression.
 */
export const ICD10_CODE_PATTERN =
  /^[A-Z]([0-9][0-9A-Z]|[A-Z][0-9])(\.[0-9A-Z]{1,4})?$/;

/** The CDC files leave the dot out: `J069` is written `J06.9`. */
export function toDottedIcd10Code(undottedCode: string): string {
  return undottedCode.length > 3
    ? `${undottedCode.slice(0, 3)}.${undottedCode.slice(3)}`
    : undottedCode;
}
