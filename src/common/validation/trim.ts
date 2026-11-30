import { Transform } from 'class-transformer';

/** Trims surrounding whitespace from string input; other values pass through. */
export const Trim = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim() : value,
  );

/** Like `Trim`, and blank text becomes `null` (an optional field left empty means "no value"). */
export const TrimToNull = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const trimmed = value.trim();
    return trimmed === '' ? null : trimmed;
  });

/**
 * Blank text becomes `null`; any other text is kept exactly as typed. For notes
 * saved while the user types (plans/04-encounters §5.2): trimming would eat the
 * space they just typed.
 */
export const BlankToNull = () =>
  Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' && value.trim() === '' ? null : value,
  );
