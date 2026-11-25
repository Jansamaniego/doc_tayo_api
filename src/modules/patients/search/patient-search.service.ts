import { Injectable } from '@nestjs/common';
import { pageMeta } from '../../../common/dto/pagination.js';
import { normalizePhoneNumber } from '../phone-number.js';
import { PatientNameSearch } from '../../../prisma/patient-name-search.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import type { Patient } from '../../../generated/prisma/client.js';
import type {
  DuplicateReason,
  ListPatientsQuery,
  PossibleDuplicatesQuery,
} from '../dto/patient.dto.js';
import { parsePatientNumberQuery } from '../registration/patient-number.js';

const MAX_DUPLICATE_CANDIDATES = 5;

/** Uses the tenant-scoped client and the clinic-bound name search; never the unscoped client. */
@Injectable()
export class PatientSearchService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly nameSearch: PatientNameSearch,
  ) {}

  /**
   * Without `q`: by last name. With `q`: a patient number (exact), a phone
   * number in any format (exact), otherwise a name (typo and accent tolerant,
   * best match first). Archived patients are hidden unless asked for.
   */
  async listPatients(query: ListPatientsQuery) {
    const archivedFilter = query.includeArchived ? {} : { archivedAt: null };
    const skip = (query.page - 1) * query.pageSize;
    const searchText = query.q;

    const exactMatchFilter = searchText
      ? this.exactMatchFilterFor(searchText)
      : undefined;

    if (searchText && !exactMatchFilter) {
      const { patientIds, totalItems } = await this.nameSearch.searchByName({
        searchText,
        includeArchived: query.includeArchived ?? false,
        skip,
        take: query.pageSize,
      });
      const patientRows = await this.loadInOrder(patientIds);
      return {
        patientRows,
        meta: pageMeta(query.page, query.pageSize, totalItems),
      };
    }

    const where = { ...archivedFilter, ...exactMatchFilter };
    const [patientRows, totalItems] = await Promise.all([
      this.db.patient.findMany({
        where,
        orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
        skip,
        take: query.pageSize,
      }),
      this.db.patient.count({ where }),
    ]);
    return {
      patientRows,
      meta: pageMeta(query.page, query.pageSize, totalItems),
    };
  }

  /**
   * Up to five existing patients the one being registered may already be:
   * the same phone number, or a similar name with the same birth date. Archived
   * patients are included (a re-registration is the likeliest duplicate). Never
   * blocks registration: the front desk decides.
   */
  async findPossibleDuplicates(query: PossibleDuplicatesQuery) {
    const candidates: { reason: DuplicateReason; patientRow: Patient }[] = [];
    const seenPatientIds = new Set<string>();
    const add = (reason: DuplicateReason, patientRows: Patient[]) => {
      for (const patientRow of patientRows) {
        if (seenPatientIds.has(patientRow.id)) continue;
        seenPatientIds.add(patientRow.id);
        candidates.push({ reason, patientRow });
      }
    };

    if (query.phone) {
      add(
        'same_phone',
        await this.db.patient.findMany({
          where: { phone: query.phone },
          orderBy: [{ lastName: 'asc' }, { firstName: 'asc' }, { id: 'asc' }],
          take: MAX_DUPLICATE_CANDIDATES,
        }),
      );
    }
    if (query.firstName && query.lastName && query.birthDate) {
      const patientIds = await this.nameSearch.findIdsWithSimilarName({
        searchText: `${query.firstName} ${query.lastName}`,
        birthDate: query.birthDate,
        limit: MAX_DUPLICATE_CANDIDATES,
      });
      add('similar_name_same_birth_date', await this.loadInOrder(patientIds));
    }
    return candidates.slice(0, MAX_DUPLICATE_CANDIDATES);
  }

  /** A patient number or a phone number is an exact lookup; a name is not. */
  private exactMatchFilterFor(
    searchText: string,
  ): { patientNumber: string } | { phone: string } | undefined {
    const patientNumber = parsePatientNumberQuery(searchText);
    if (patientNumber) return { patientNumber };
    const phone = normalizePhoneNumber(searchText);
    if (phone) return { phone };
    return undefined;
  }

  /** Loads the rows through the tenant client, in the order of `patientIds`. */
  private async loadInOrder(patientIds: string[]): Promise<Patient[]> {
    if (patientIds.length === 0) return [];
    const patientRows = await this.db.patient.findMany({
      where: { id: { in: patientIds } },
    });
    const byId = new Map(patientRows.map((row) => [row.id, row]));
    return patientIds.flatMap((id) => byId.get(id) ?? []);
  }
}
