import { Transform } from 'class-transformer';
import { normalizeEmail } from './email.js';

/** Emails are stored trimmed and lower-case; blank means "no email". */
export const NormalizeEmail = () =>
  Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') return value;
    const normalized = normalizeEmail(value);
    return normalized === '' ? null : normalized;
  });
