// Loads (or replaces) the ICD-10-CM code list searched by GET /icd10-codes
// (plans/04-core-clinic-apis.md §6.7, D8; ADR-0019).
//
//   npm run icd10:load -- path/to/icd10cm-order-2026.txt     (builds first, reads .env)
//
// The file is the CDC's "order" file, in the yearly "Code Descriptions" zip at
// https://ftp.cdc.gov/pub/Health_Statistics/NCHS/Publications/ICD10CM/
// Uses the OWNER role (DATABASE_MIGRATION_URL): the runtime role may only read
// the table. Replaces the whole list in one transaction; running it twice is
// harmless.
import { readFileSync } from 'node:fs';
import { PrismaPg } from '@prisma/adapter-pg';

const orderFilePath = process.argv[2];
if (!orderFilePath) {
  process.stderr.write(
    'Usage: npm run icd10:load -- <icd10cm-order-YYYY.txt>\n',
  );
  process.exit(2);
}
const ownerUrl = process.env.DATABASE_MIGRATION_URL;
if (!ownerUrl) {
  process.stderr.write('Set DATABASE_MIGRATION_URL (the owner role).\n');
  process.exit(2);
}

const { PrismaClient } = await import('../../dist/generated/prisma/client.js');
const { parseIcd10OrderFile } =
  await import('../../dist/modules/reference/icd10/icd10-order-file.js');
const { loadIcd10Codes } =
  await import('../../dist/modules/reference/icd10/load-icd10-codes.js');

const ownerClient = new PrismaClient({
  adapter: new PrismaPg({ connectionString: ownerUrl, max: 1 }),
});
try {
  const entries = parseIcd10OrderFile(readFileSync(orderFilePath, 'utf8'));
  const { loadedCount } = await loadIcd10Codes(ownerClient, entries);
  process.stdout.write(`Loaded ${loadedCount} ICD-10-CM codes.\n`);
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
} finally {
  await ownerClient.$disconnect();
}
