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
