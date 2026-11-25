import {
  formatPatientNumber,
  parsePatientNumberQuery,
} from './patient-number.js';

describe('formatPatientNumber (plans/04 §7.1)', () => {
  it.each([
    [1, 'P-000001'],
    [42, 'P-000042'],
    [123456, 'P-123456'],
    [999999, 'P-999999'],
    // More digits when needed: never truncated.
    [1000000, 'P-1000000'],
    [12345678, 'P-12345678'],
  ])('%i -> %s', (sequence, expected) => {
    expect(formatPatientNumber(sequence)).toBe(expected);
  });

  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'refuses the sequence %s',
    (sequence) => {
      expect(() => formatPatientNumber(sequence)).toThrow();
    },
  );
});

describe('parsePatientNumberQuery: does this search text name a patient number?', () => {
  it.each([
    ['P-000123', 'P-000123'],
    ['p-000123', 'P-000123'],
    ['P-123', 'P-000123'],
    ['p-123', 'P-000123'],
    ['P000123', 'P-000123'],
    ['p123', 'P-000123'],
    ['  P-000123  ', 'P-000123'],
    ['P-0000123', 'P-000123'], // extra leading zeros
    ['P-1234567', 'P-1234567'],
  ])('%j is %s', (text, expected) => {
    expect(parsePatientNumberQuery(text)).toBe(expected);
  });

  it.each([
    '', // nothing
    '123', // bare digits could be a phone or a year
    'P-', // no digits
    'P-abc',
    'P-0', // there is no patient zero
    'P-00000',
    'PX-1',
    'Pedro', // a name that starts with P
    'P-12 34', // inner space
    'P--1',
    'P-1.5',
  ])('%j is not a patient number', (text) => {
    expect(parsePatientNumberQuery(text)).toBeNull();
  });
});
