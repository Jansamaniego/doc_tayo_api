import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseIcd10OrderFile } from './icd10-order-file.js';

/** Lines laid out as the CDC's `icd10cm-order-YYYY.txt` lays them out. */
const orderLine = ({
  orderNumber,
  undottedCode,
  completeFlag,
  shortDescription,
  longDescription,
}: {
  orderNumber: number;
  undottedCode: string;
  completeFlag: '0' | '1';
  shortDescription: string;
  longDescription: string;
}) =>
  `${String(orderNumber).padStart(5, '0')} ${undottedCode.padEnd(7)} ${completeFlag} ${shortDescription.padEnd(60)} ${longDescription}`;

describe('parseIcd10OrderFile', () => {
  it('reads the code with its dot, the long description and whether the code is complete', () => {
    const fileText = [
      orderLine({
        orderNumber: 13386,
        undottedCode: 'J06',
        completeFlag: '0',
        shortDescription:
          'Acute upper resp infections of multiple and unsp sites',
        longDescription:
          'Acute upper respiratory infections of multiple and unspecified sites',
      }),
      orderLine({
        orderNumber: 13388,
        undottedCode: 'J069',
        completeFlag: '1',
        shortDescription: 'Acute upper respiratory infection, unspecified',
        longDescription: 'Acute upper respiratory infection, unspecified  ',
      }),
    ].join('\r\n');
    expect(parseIcd10OrderFile(fileText)).toEqual([
      {
        code: 'J06',
        description:
          'Acute upper respiratory infections of multiple and unspecified sites',
        isComplete: false,
      },
      {
        code: 'J06.9',
        description: 'Acute upper respiratory infection, unspecified',
        isComplete: true,
      },
    ]);
  });

  it('skips blank lines, including a trailing newline', () => {
    const fileText = `\n${orderLine({
      orderNumber: 656,
      undottedCode: 'A90',
      completeFlag: '1',
      shortDescription: 'Dengue fever [classical dengue]',
      longDescription: 'Dengue fever [classical dengue]',
    })}\r\n\r\n`;
    expect(parseIcd10OrderFile(fileText)).toEqual([
      {
        code: 'A90',
        description: 'Dengue fever [classical dengue]',
        isComplete: true,
      },
    ]);
  });

  it('reads the real CDC file layout (fixture taken from the 2026 release)', () => {
    const fileText = readFileSync(
      join(process.cwd(), 'test', 'fixtures', 'icd10cm-order-sample.txt'),
      'utf8',
    );
    const entries = parseIcd10OrderFile(fileText);
    expect(entries).toHaveLength(50);
    expect(entries).toContainEqual({
      code: 'T36.0X1A',
      description:
        'Poisoning by penicillins, accidental (unintentional), initial encounter',
      isComplete: true,
    });
    expect(entries).toContainEqual({
      code: 'QA0',
      description:
        'Neurodevelopmental disorders related to specific genetic pathogenic variants',
      isComplete: false,
    });
    expect(entries).toContainEqual({
      code: 'C4A',
      description: 'Merkel cell carcinoma',
      isComplete: false,
    });
  });

  it.each([
    ['a line too short to hold a description', '00001 A00     0 Cholera'],
    [
      'a flag other than 0 or 1',
      orderLine({
        orderNumber: 1,
        undottedCode: 'A00',
        completeFlag: '2' as '0',
        shortDescription: 'Cholera',
        longDescription: 'Cholera',
      }),
    ],
    [
      'a code that is not ICD-10',
      orderLine({
        orderNumber: 1,
        undottedCode: '0A0',
        completeFlag: '1',
        shortDescription: 'Cholera',
        longDescription: 'Cholera',
      }),
    ],
    [
      'an order number that is not a number',
      orderLine({
        orderNumber: 1,
        undottedCode: 'A00',
        completeFlag: '1',
        shortDescription: 'Cholera',
        longDescription: 'Cholera',
      }).replace('00001', 'ABCDE'),
    ],
  ])('refuses %s, naming the line', (_reason, badLine) => {
    const goodLine = orderLine({
      orderNumber: 656,
      undottedCode: 'A90',
      completeFlag: '1',
      shortDescription: 'Dengue fever',
      longDescription: 'Dengue fever',
    });
    expect(() => parseIcd10OrderFile(`${goodLine}\n${badLine}`)).toThrow(
      /line 2/,
    );
  });

  it('refuses a code listed twice', () => {
    const line = orderLine({
      orderNumber: 656,
      undottedCode: 'A90',
      completeFlag: '1',
      shortDescription: 'Dengue fever',
      longDescription: 'Dengue fever',
    });
    expect(() => parseIcd10OrderFile(`${line}\n${line}`)).toThrow(
      /line 2.*A90/,
    );
  });

  it('refuses a file with no codes', () => {
    expect(() => parseIcd10OrderFile('\r\n')).toThrow(/no codes/);
  });
});
