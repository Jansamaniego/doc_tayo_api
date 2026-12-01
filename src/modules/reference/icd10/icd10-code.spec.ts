import { ICD10_CODE_PATTERN, toDottedIcd10Code } from './icd10-code.js';

describe('ICD10_CODE_PATTERN', () => {
  it.each([
    'A90',
    'J06',
    'J06.9',
    'C4A.0',
    'S72.001A',
    'T36.0X1A',
    'Z3A.01',
    'QA0',
    'QA0.0101',
  ])('accepts %s', (code) => {
    expect(ICD10_CODE_PATTERN.test(code)).toBe(true);
  });

  it.each([
    'XYZ',
    'QAA',
    'Q0',
    'J6.9',
    'J06.',
    'J06.12345',
    '06.9',
    'j06.9',
    'J069',
    '',
  ])('refuses %s', (code) => {
    expect(ICD10_CODE_PATTERN.test(code)).toBe(false);
  });
});

describe('toDottedIcd10Code', () => {
  it.each([
    ['A90', 'A90'],
    ['J069', 'J06.9'],
    ['C4A0', 'C4A.0'],
    ['S72001A', 'S72.001A'],
    ['QA00101', 'QA0.0101'],
  ])('writes %s as %s', (undottedCode, dottedCode) => {
    expect(toDottedIcd10Code(undottedCode)).toBe(dottedCode);
  });
});
