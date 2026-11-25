import { normalizePhoneNumber } from './phone-number.js';

describe('normalizePhoneNumber (plans/04 §7.10, D12)', () => {
  it.each([
    ['09171234567', '+639171234567'],
    ['0917 123 4567', '+639171234567'],
    ['0917-123-4567', '+639171234567'],
    ['(0917) 123.4567', '+639171234567'],
    ['  09171234567  ', '+639171234567'],
    ['639171234567', '+639171234567'],
    ['63 917 123 4567', '+639171234567'],
    ['+639171234567', '+639171234567'],
    ['+63 917 123 4567', '+639171234567'],
    ['+63-917-123-4567', '+639171234567'],
    // Other countries: already international, 7 to 15 digits.
    ['+14155552671', '+14155552671'],
    ['+1 (415) 555-2671', '+14155552671'],
    ['+1234567', '+1234567'],
    ['+123456789012345', '+123456789012345'],
  ])('accepts %j and stores %j', (input, expected) => {
    expect(normalizePhoneNumber(input)).toBe(expected);
  });

  it.each([
    '', // nothing
    '   ',
    'abc',
    '0917abc4567', // letters
    '0917/123/4567', // a separator we do not accept
    '9171234567', // 10 digits without a prefix: ambiguous
    '0917123456', // too short for a Philippine mobile
    '091712345678', // too long
    '08171234567', // 11 digits but not a 09 mobile
    '02-8123-4567', // landline
    '6391712345', // 63 but too short
    '6391712345678', // 63 but too long
    '+', // sign only
    '++639171234567', // two signs
    '+63917+1234567', // sign in the middle
    '+123456', // 6 digits: too short
    '+1234567890123456', // 16 digits: too long
    '+0', // not a number
  ])('refuses %j', (input) => {
    expect(normalizePhoneNumber(input)).toBeNull();
  });

  it('is stable: normalising a normalised number changes nothing', () => {
    const once = normalizePhoneNumber('0917 123 4567')!;
    expect(normalizePhoneNumber(once)).toBe(once);
  });
});
