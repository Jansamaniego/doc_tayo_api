const PATIENT_NUMBER_PREFIX = 'P-';
const MINIMUM_DIGITS = 6;

/** `1` becomes `P-000001`; past six digits the number simply grows (`P-1000000`). */
export function formatPatientNumber(sequence: number): string {
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new RangeError('A patient number sequence is a positive integer.');
  }
  return `${PATIENT_NUMBER_PREFIX}${String(sequence).padStart(MINIMUM_DIGITS, '0')}`;
}

/**
 * Does this search text name a patient number (`P-000123`, `p-123`, `P123`)?
 * Returns the canonical number to look up, or `null` when the text is
 * something else (a name that starts with P, bare digits that could be a
 * phone number, a number past the last one handed out).
 */
export function parsePatientNumberQuery(searchText: string): string | null {
  const match = /^p-?(\d+)$/i.exec(searchText.trim());
  if (!match) return null;
  const sequence = Number(match[1]);
  return sequence >= 1 && Number.isSafeInteger(sequence)
    ? formatPatientNumber(sequence)
    : null;
}
