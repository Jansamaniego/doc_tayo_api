import { parseIcd10CodePrefix } from './icd10-search-text.js';

describe('parseIcd10CodePrefix', () => {
  it.each([
    ['j06.9', 'J06.9'],
    ['J069', 'J06.9'],
    [' j06 ', 'J06'],
    ['J0', 'J0'],
    ['J06.', 'J06'],
    ['c4a', 'C4A'],
    ['s72001a', 'S72.001A'],
    ['t36.0x', 'T36.0X'],
    ['qa0', 'QA0'],
    ['qa001', 'QA0.01'],
    ['b12', 'B12'],
  ])('reads %s as the code prefix %s', (searchText, codePrefix) => {
    expect(parseIcd10CodePrefix(searchText)).toBe(codePrefix);
  });

  it.each([
    'dengue',
    '  Upper   respiratory ',
    'type 2 diabetes',
    'A90 dengue',
    'J06.12345',
    '%',
    'TB',
    'qa',
    'J0ABCDEF',
  ])('reads %s as description words, not a code', (searchText) => {
    expect(parseIcd10CodePrefix(searchText)).toBeNull();
  });
});
