import type { PrismaClient } from '../../../generated/prisma/client.js';
import type { Icd10CodeEntry } from './icd10-order-file.js';

const INSERT_BATCH_SIZE = 1000;
/** About 100 000 codes take a few seconds; Prisma's default is 5. */
const LOAD_TRANSACTION_TIMEOUT_MS = 300_000;

/**
 * Replaces the whole ICD-10 code list in one transaction, so a new release
 * drops retired codes and a refused list leaves the old one in place. Needs
 * the owner role: the runtime role may only read `icd10_codes`.
 */
export async function loadIcd10Codes(
  db: Pick<PrismaClient, '$transaction' | '$executeRaw'>,
  entries: Icd10CodeEntry[],
): Promise<{ loadedCount: number }> {
  await db.$transaction(
    async (tx) => {
      await tx.icd10Code.deleteMany();
      for (
        let batchStart = 0;
        batchStart < entries.length;
        batchStart += INSERT_BATCH_SIZE
      ) {
        await tx.icd10Code.createMany({
          data: entries.slice(batchStart, batchStart + INSERT_BATCH_SIZE),
        });
      }
    },
    { timeout: LOAD_TRANSACTION_TIMEOUT_MS },
  );
  // Fresh statistics for the search plans; only the owner may analyze.
  await db.$executeRaw`ANALYZE icd10_codes`;
  return { loadedCount: entries.length };
}
