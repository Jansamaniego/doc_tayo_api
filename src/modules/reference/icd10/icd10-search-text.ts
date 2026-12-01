import { toDottedIcd10Code } from './icd10-code.js';

/**
 * The start of a code, with or without its dot: `J0`, `J069`, `C4A.0`, `QA0`.
 * Two letters (`TB`) are words, not the start of a `QA0`-style code.
 */
const CODE_PREFIX_PATTERN =
  /^([A-Z][0-9]|[A-Z]([0-9][0-9A-Z]|[A-Z][0-9])\.?[0-9A-Z]{0,4})$/;

/**
 * The start of a code the user typed in the diagnosis box, written as codes
 * are stored (capitals, the dot after the third character), or `null` when the
 * text is not shaped like one (description words).
 */
export function parseIcd10CodePrefix(searchText: string): string | null {
  const upperCaseText = searchText.trim().toUpperCase();
  if (!CODE_PREFIX_PATTERN.test(upperCaseText)) return null;
  return toDottedIcd10Code(upperCaseText.replace('.', ''));
}
