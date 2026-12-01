import { Injectable } from '@nestjs/common';
import { RequestContext } from '../context/request-context.js';
import { PrismaService } from './prisma.service.js';

/** Characters that mean something in a `LIKE` pattern, escaped so search text stays plain text. */
const BACKSLASH = '\\';
const ESCAPED_BACKSLASH = '\\\\';
const ESCAPED_PERCENT = '\\%';
const ESCAPED_UNDERSCORE = '\\_';

/**
 * Typo-tolerant patient name search (plans/04 §7.2). Prisma has no trigram
 * operator, so this is a small, tagged `$queryRaw` that returns patient IDS
 * only; the rows are then loaded through the tenant client.
 *
 * The tenant-safety rule lives here, not in the callers: the clinic is
 * read from the request context (it throws without one, like the tenant
 * client) and written into the SQL, so a caller cannot forget it or pass
 * another clinic's id. `modules/patients` therefore never needs the unscoped
 * `PrismaService`.
 *
 * The search text is normalised by the DATABASE with the same expression that
 * builds `patients.search_name` (lower case, no accents, single spaces), so the
 * two always agree. The regex is written `\\s+`: in a tagged template a lone
 * `\s` reaches SQL as a plain `s`.
 */
@Injectable()
export class PatientNameSearch {
  constructor(
    private readonly prisma: PrismaService,
    private readonly context: RequestContext,
  ) {}

  /**
   * Patients of this clinic whose name looks like `searchText`: a similar name
   * (typos, accents), or a name or any word of it that STARTS with the text.
   * Best match first, then by last name.
   */
  async searchByName({
    searchText,
    includeArchived,
    skip,
    take,
  }: {
    searchText: string;
    includeArchived: boolean;
    skip: number;
    take: number;
  }): Promise<{ patientIds: string[]; totalItems: number }> {
    const tenantId = this.context.requireTenant();
    const rows = await this.prisma.$queryRaw<
      { id: string; total_items: number }[]
    >`
      WITH search AS (
        SELECT lower(immutable_unaccent(regexp_replace(btrim(${searchText}), '\\s+', ' ', 'g'))) AS normalized
      ), pattern AS (
        SELECT normalized,
               replace(replace(replace(normalized, ${BACKSLASH}, ${ESCAPED_BACKSLASH}), '%', ${ESCAPED_PERCENT}), '_', ${ESCAPED_UNDERSCORE}) AS escaped
          FROM search
      )
      SELECT patient.id, (count(*) OVER ())::int AS total_items
        FROM patients patient CROSS JOIN pattern
       WHERE patient.tenant_id = ${tenantId}::uuid
         AND (${includeArchived}::boolean OR patient.archived_at IS NULL)
         AND (patient.search_name % pattern.normalized
              OR patient.search_name LIKE pattern.escaped || '%'
              OR patient.search_name LIKE '% ' || pattern.escaped || '%')
       ORDER BY similarity(patient.search_name, pattern.normalized) DESC,
                patient.last_name, patient.first_name, patient.id
       LIMIT ${take}::int OFFSET ${skip}::int`;
    return {
      patientIds: rows.map((row) => row.id),
      totalItems: rows[0]?.total_items ?? 0,
    };
  }

  /** Patients of this clinic born on `birthDate` whose name is similar to `searchText` (archived included). */
  async findIdsWithSimilarName({
    searchText,
    birthDate,
    limit,
  }: {
    searchText: string;
    /** `YYYY-MM-DD`. */
    birthDate: string;
    limit: number;
  }): Promise<string[]> {
    const tenantId = this.context.requireTenant();
    const rows = await this.prisma.$queryRaw<{ id: string }[]>`
      WITH search AS (
        SELECT lower(immutable_unaccent(regexp_replace(btrim(${searchText}), '\\s+', ' ', 'g'))) AS normalized
      )
      SELECT patient.id
        FROM patients patient CROSS JOIN search
       WHERE patient.tenant_id = ${tenantId}::uuid
         AND patient.birth_date = ${birthDate}::date
         AND patient.search_name % search.normalized
       ORDER BY similarity(patient.search_name, search.normalized) DESC, patient.id
       LIMIT ${limit}::int`;
    return rows.map((row) => row.id);
  }
}
