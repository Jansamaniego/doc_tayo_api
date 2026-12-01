import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { ThrottlerStorage } from '@nestjs/throttler';
import request from 'supertest';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { loadIcd10Codes } from '../src/modules/reference/icd10/load-icd10-codes.js';
import { parseIcd10OrderFile } from '../src/modules/reference/icd10/icd10-order-file.js';
import { createTestApp } from './setup/create-test-app.js';
import {
  createAppClient,
  createOwnerClient,
  resetTenancyData,
} from './support/db.js';
import type { ResettableThrottlerStorage } from './support/resettable-throttler-storage.js';
import { bearer } from './support/test-authenticator.js';
import { type SeededClinic, seedClinic } from './support/tenancy-fixtures.js';

const API = '/api/v1';
/** Real lines of the CDC's 2026 ICD-10-CM order file. */
const SAMPLE_ENTRIES = parseIcd10OrderFile(
  readFileSync(
    join(process.cwd(), 'test', 'fixtures', 'icd10cm-order-sample.txt'),
    'utf8',
  ),
);

/** The ICD-10 code lookup (plans/04-core-clinic-apis.md §6.7, D8). */
describe('ICD-10 code lookup (real PostgreSQL)', () => {
  let app: NestExpressApplication;
  let owner: PrismaClient;
  let runtime: PrismaClient;
  let clinic: SeededClinic;

  beforeAll(async () => {
    owner = createOwnerClient();
    runtime = createAppClient();
    app = await createTestApp();
  });
  afterAll(async () => {
    await app.close();
    await owner.$disconnect();
    await runtime.$disconnect();
  });
  beforeEach(async () => {
    (app.get(ThrottlerStorage) as ResettableThrottlerStorage).reset();
    await resetTenancyData(owner);
    await loadIcd10Codes(owner, SAMPLE_ENTRIES);
    clinic = await seedClinic(owner, 'clinic-a', [
      { email: 'a-owner@example.com', roles: ['owner'] },
      { email: 'a-admin@example.com', roles: ['clinic_admin'] },
      { email: 'a-doctor@example.com', roles: ['doctor'] },
      { email: 'a-nurse@example.com', roles: ['nurse'] },
      { email: 'a-recep@example.com', roles: ['receptionist'] },
    ]);
  });

  const http = () => request(app.getHttpServer());
  const asMember = (email: string) =>
    bearer(clinic.members[email]!.userId, clinic.tenantId);
  const search = (query: object, token = asMember('a-doctor@example.com')) =>
    http().get(`${API}/icd10-codes`).query(query).set('Authorization', token);
  const codesOf = (body: { data: { code: string }[] }) =>
    body.data.map((match) => match.code);
  const fieldCodes = (body: {
    error: { details?: { field: string; code: string }[] };
  }) => {
    const codes: Record<string, string[]> = {};
    for (const detail of body.error.details ?? [])
      (codes[detail.field] ??= []).push(detail.code);
    return codes;
  };

  describe('searching', () => {
    it('finds codes by prefix, written with or without the dot, the heading first', async () => {
      const withDot = await search({ q: 'j06' }).expect(200);
      expect(withDot.body.data).toEqual([
        {
          code: 'J06',
          description:
            'Acute upper respiratory infections of multiple and unspecified sites',
          isComplete: false,
        },
        {
          code: 'J06.0',
          description: 'Acute laryngopharyngitis',
          isComplete: true,
        },
        {
          code: 'J06.9',
          description: 'Acute upper respiratory infection, unspecified',
          isComplete: true,
        },
      ]);
      expect(codesOf((await search({ q: 'J069' }).expect(200)).body)).toEqual([
        'J06.9',
      ]);
      expect(codesOf((await search({ q: 'c4a' }).expect(200)).body)).toEqual([
        'C4A',
        'C4A.0',
      ]);
      expect(
        codesOf((await search({ q: 't36.0x1' }).expect(200)).body),
      ).toEqual(['T36.0X1A']);
      expect(codesOf((await search({ q: 'qa0' }).expect(200)).body)).toEqual([
        'QA0',
        'QA0.0101',
      ]);
    });

    it('finds codes by words of the description, any case, best match first', async () => {
      expect(codesOf((await search({ q: 'Dengue' }).expect(200)).body)).toEqual(
        ['A90', 'A91'],
      );
      expect(
        codesOf((await search({ q: 'upper respiratory' }).expect(200)).body),
      ).toEqual(['J06', 'J06.9']);
      expect(
        codesOf((await search({ q: 'type 2 diabetes' }).expect(200)).body),
      ).toEqual(['E11', 'E11.9']);
    });

    it('reads text that looks like a code but matches none as description words', async () => {
      expect(codesOf((await search({ q: 'B12' }).expect(200)).body)).toEqual([
        'D51',
        'D51.0',
      ]);
    });

    it('tolerates typing errors in the description', async () => {
      expect(
        codesOf((await search({ q: 'hypertensoin' }).expect(200)).body),
      ).toEqual(['I10']);
      expect(codesOf((await search({ q: 'asthm' }).expect(200)).body)).toEqual(
        expect.arrayContaining(['J45', 'J45.20']),
      );
    });

    it('returns at most 20 matches', async () => {
      const prefixMatches = await search({ q: 'A0' }).expect(200);
      expect(prefixMatches.body.data).toHaveLength(20);
      expect(prefixMatches.body.data[0].code).toBe('A00');
      const textMatches = await search({ q: 'salmonella' }).expect(200);
      expect(textMatches.body.data.length).toBeGreaterThan(0);
      expect(textMatches.body.data.length).toBeLessThanOrEqual(20);
    });

    it('treats LIKE wildcards as plain text and answers an empty list when nothing matches', async () => {
      expect((await search({ q: '%%' }).expect(200)).body.data).toEqual([]);
      expect((await search({ q: '__' }).expect(200)).body.data).toEqual([]);
      expect((await search({ q: 'Z99' }).expect(200)).body.data).toEqual([]);
    });

    it('answers an empty list while no code list is loaded', async () => {
      await owner.$executeRawUnsafe('TRUNCATE icd10_codes');
      expect((await search({ q: 'dengue' }).expect(200)).body.data).toEqual([]);
    });
  });

  describe('validation', () => {
    it.each([
      [{}, 'q', 'REQUIRED'],
      [{ q: '   ' }, 'q', 'REQUIRED'],
      [{ q: 'J' }, 'q', 'TOO_SHORT'],
      [{ q: 'x'.repeat(101) }, 'q', 'TOO_LONG'],
    ])('refuses %j', async (query, field, code) => {
      const res = await search(query).expect(400);
      expect(res.body.error.code).toBe('VALIDATION_FAILED');
      expect(Object.keys(fieldCodes(res.body))).toEqual([field]);
      expect(fieldCodes(res.body)[field]).toContain(code);
    });

    it('refuses unknown query fields', async () => {
      const res = await search({ q: 'J06', limit: 50 }).expect(400);
      expect(fieldCodes(res.body)).toEqual({ limit: ['UNKNOWN_FIELD'] });
    });
  });

  describe('access', () => {
    it.each([
      'a-owner@example.com',
      'a-admin@example.com',
      'a-doctor@example.com',
      'a-nurse@example.com',
      'a-recep@example.com',
    ])('is open to every role of the clinic (%s)', async (email) => {
      await search({ q: 'J06' }, asMember(email)).expect(200);
    });

    it('needs a signed-in user', async () => {
      const res = await http()
        .get(`${API}/icd10-codes`)
        .query({ q: 'J06' })
        .expect(401);
      expect(res.body.error.code).toBe('UNAUTHENTICATED');
    });
  });

  describe('loading the list', () => {
    it('replaces the whole list, so a code dropped from the new release disappears', async () => {
      const loaded = await loadIcd10Codes(owner, [
        { code: 'A90', description: 'Dengue fever', isComplete: true },
        { code: 'J06.9', description: 'Acute URI', isComplete: true },
      ]);
      expect(loaded).toEqual({ loadedCount: 2 });
      expect(
        (await owner.icd10Code.findMany({ orderBy: { code: 'asc' } })).map(
          (row) => row.code,
        ),
      ).toEqual(['A90', 'J06.9']);
      expect((await search({ q: 'J06.9' }).expect(200)).body.data).toEqual([
        { code: 'J06.9', description: 'Acute URI', isComplete: true },
      ]);
    });

    it('loads more rows than one insert batch holds', async () => {
      const manyEntries = Array.from({ length: 2500 }, (_unused, index) => ({
        code: `A${String(10 + (index % 90)).padStart(2, '0')}.${String(index).padStart(4, '0')}`,
        description: `Code number ${index}`,
        isComplete: true,
      }));
      expect(await loadIcd10Codes(owner, manyEntries)).toEqual({
        loadedCount: 2500,
      });
      expect(await owner.icd10Code.count()).toBe(2500);
    });

    it('keeps the previous list when the new one is refused by the database', async () => {
      await expect(
        loadIcd10Codes(owner, [
          { code: 'A90', description: 'Dengue fever', isComplete: true },
          { code: 'BAD', description: 'Not a code', isComplete: true },
        ]),
      ).rejects.toThrow(/check|23514/i);
      expect(await owner.icd10Code.count()).toBe(SAMPLE_ENTRIES.length);
    });
  });

  describe('the table (migration 20261204000000_icd10_codes)', () => {
    it('is read-only to the runtime role', async () => {
      await expect(runtime.icd10Code.count()).resolves.toBe(
        SAMPLE_ENTRIES.length,
      );
      for (const statement of [
        `INSERT INTO icd10_codes (code, description, is_complete) VALUES ('Z00', 'x', true)`,
        `UPDATE icd10_codes SET description = 'x' WHERE code = 'A90'`,
        `DELETE FROM icd10_codes WHERE code = 'A90'`,
        `TRUNCATE icd10_codes`,
      ]) {
        await expect(
          runtime.$executeRawUnsafe(statement),
          statement,
        ).rejects.toThrow(/permission denied|42501/i);
      }
    });

    it('checks the code format and a non-blank description', async () => {
      for (const [code, description] of [
        ['j06.9', 'lower case'],
        ['J069', 'no dot'],
        ['J06.', 'trailing dot'],
        ['Z01', '  '],
      ]) {
        await expect(
          owner.$executeRawUnsafe(
            `INSERT INTO icd10_codes (code, description, is_complete) VALUES ($1, $2, true)`,
            code,
            description,
          ),
          code,
        ).rejects.toThrow(/check|23514/i);
      }
    });

    it('keeps an accent-free, lower-case copy of the description for search', async () => {
      await owner.$executeRawUnsafe(
        `INSERT INTO icd10_codes (code, description, is_complete) VALUES ('Z01', 'Café  Au LAIT', true)`,
      );
      const rows = await owner.$queryRawUnsafe<{ searchable: string }[]>(
        `SELECT searchable FROM icd10_codes WHERE code = 'Z01'`,
      );
      expect(rows[0]!.searchable).toBe('cafe au lait');
    });
  });
});
