import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../../prisma/prisma.service.js';
import type { Icd10CodeResponse } from '../dto/icd10-code.dto.js';
import { parseIcd10CodePrefix } from './icd10-search-text.js';

const MAX_MATCHES = 20;

/** Characters that mean something in a `LIKE` pattern, escaped so search text stays plain text. */
const BACKSLASH = '\\';
const ESCAPED_BACKSLASH = '\\\\';
const ESCAPED_PERCENT = '\\%';
const ESCAPED_UNDERSCORE = '\\_';

interface Icd10CodeRow {
  code: string;
  description: string;
  is_complete: boolean;
}

/**
 * Searches the ICD-10-CM list (plans/04-core-clinic-apis §6.7, ADR-0019).
 * `icd10_codes` is global reference data, not a clinic's, so this reads it
 * with the unscoped client; the runtime role can only read the table. Prisma
 * has no trigram operator, hence the tagged `$queryRaw`.
 */
@Injectable()
export class Icd10CodeSearchService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * The start of a code finds that code and the ones below it, shortest
   * first. Anything else is matched against the descriptions: containing the
   * text first, then similar words (typing errors, accents), then by code. Text
   * shaped like a code that starts no code (`B12`) is read as words too.
   */
  async searchIcd10Codes(searchText: string): Promise<Icd10CodeResponse[]> {
    const codePrefix = parseIcd10CodePrefix(searchText);
    let matchingRows: Icd10CodeRow[] = [];
    if (codePrefix) matchingRows = await this.findByCodePrefix(codePrefix);
    if (matchingRows.length === 0) {
      matchingRows = await this.findByDescription(searchText);
    }
    return matchingRows.map((row) => ({
      code: row.code,
      description: row.description,
      isComplete: row.is_complete,
    }));
  }

  /** `codePrefix` holds only capitals, digits and a dot: nothing to escape. */
  private findByCodePrefix(codePrefix: string): Promise<Icd10CodeRow[]> {
    return this.prisma.$queryRaw<Icd10CodeRow[]>`
      SELECT code, description, is_complete
        FROM icd10_codes
       WHERE code LIKE ${codePrefix} || '%'
       ORDER BY length(code), code
       LIMIT ${MAX_MATCHES}::int`;
  }

  /**
   * Normalised by the same expression that builds `icd10_codes.searchable`.
   * The regex is written `\\s+`: in a tagged template a lone `\s` reaches SQL
   * as a plain `s`.
   */
  private findByDescription(text: string): Promise<Icd10CodeRow[]> {
    return this.prisma.$queryRaw<Icd10CodeRow[]>`
      WITH search AS (
        SELECT lower(immutable_unaccent(regexp_replace(btrim(${text}), '\\s+', ' ', 'g'))) AS normalized
      ), pattern AS (
        SELECT normalized,
               replace(replace(replace(normalized, ${BACKSLASH}, ${ESCAPED_BACKSLASH}), '%', ${ESCAPED_PERCENT}), '_', ${ESCAPED_UNDERSCORE}) AS escaped
          FROM search
      )
      SELECT code, description, is_complete
        FROM icd10_codes CROSS JOIN pattern
       WHERE searchable LIKE '%' || pattern.escaped || '%'
          OR pattern.normalized <% searchable
       ORDER BY (searchable LIKE '%' || pattern.escaped || '%') DESC,
                word_similarity(pattern.normalized, searchable) DESC,
                length(code), code
       LIMIT ${MAX_MATCHES}::int`;
  }
}
