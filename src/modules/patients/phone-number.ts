/** Separators people type inside a phone number. Anything else is not a phone number. */
const ACCEPTED_SEPARATORS = /[\s\-.()]/g;

/**
 * Canonical form of a phone number for storage and comparison: E.164
 * (`+639171234567`). Philippine-first (plans/04 §7.10, D12); no phone library.
 *
 *  - `09XXXXXXXXX` (11 digits) and `639XXXXXXXXX` (12 digits) become `+639XXXXXXXXX`;
 *  - anything else must already start with `+` and have 7 to 15 digits
 *    (a number from another country);
 *  - everything else, a landline written without `+` included, is refused.
 *
 * Returns `null` when the text is not a usable phone number.
 */
export function normalizePhoneNumber(input: string): string | null {
  const compact = input.trim().replace(ACCEPTED_SEPARATORS, '');
  if (/^09\d{9}$/.test(compact)) return `+63${compact.slice(1)}`;
  if (/^639\d{9}$/.test(compact)) return `+${compact}`;
  if (/^\+[1-9]\d{6,14}$/.test(compact)) return compact;
  return null;
}
