import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { TenantPrismaService } from '../../../prisma/tenant-prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { deriveAllergyState } from '../allergies/allergy-state.js';
import {
  ALLERGY_SEVERITIES,
  ALLERGY_STATUSES,
  type AllergyRow,
  toAllergyResponse,
} from '../dto/allergy.dto.js';
import {
  type ClinicalSummaryQuery,
  RECORDED_BY_RELATION,
} from '../dto/clinical-entry.dto.js';
import type { ClinicalSummaryResponse } from '../dto/clinical-summary.dto.js';
import {
  CONDITION_STATUSES,
  type ConditionRow,
  toConditionResponse,
} from '../dto/condition.dto.js';
import {
  HISTORY_CATEGORIES,
  type HistoryEntryRow,
  toHistoryEntryResponse,
} from '../dto/history-entry.dto.js';
import {
  MEDICATION_STATUSES,
  type MedicationRow,
  toMedicationResponse,
} from '../dto/medication.dto.js';

/** Sorts by the position of a value in its declared order (status, severity, category). */
const byDeclaredOrder =
  <Value extends string>(declaredOrder: readonly Value[]) =>
  (first: Value, second: Value) =>
    declaredOrder.indexOf(first) - declaredOrder.indexOf(second);

const newestFirst = (first: { createdAt: Date }, second: { createdAt: Date }) =>
  second.createdAt.getTime() - first.createdAt.getTime();

/** Partial dates sort as text; an entry without a date goes after the dated ones. */
const latestDateFirst = (first: string | null, second: string | null) => {
  if (first === second) return 0;
  if (first === null) return 1;
  if (second === null) return -1;
  return first < second ? 1 : -1;
};

const compareAllergies = (first: AllergyRow, second: AllergyRow) =>
  byDeclaredOrder(ALLERGY_STATUSES)(first.status, second.status) ||
  byDeclaredOrder(ALLERGY_SEVERITIES)(first.severity, second.severity) ||
  newestFirst(first, second);

const compareConditions = (first: ConditionRow, second: ConditionRow) =>
  byDeclaredOrder(CONDITION_STATUSES)(first.status, second.status) ||
  newestFirst(first, second);

const compareMedications = (first: MedicationRow, second: MedicationRow) =>
  byDeclaredOrder(MEDICATION_STATUSES)(first.status, second.status) ||
  newestFirst(first, second);

const compareHistoryEntries = (
  first: HistoryEntryRow,
  second: HistoryEntryRow,
) =>
  byDeclaredOrder(HISTORY_CATEGORIES)(first.category, second.category) ||
  latestDateFirst(first.occurredOn, second.occurredOn) ||
  newestFirst(first, second);

/**
 * The whole clinical summary of a patient in one read (plans/04-clinical-history
 * §5.1, H7: not paginated, at most 200 entries a section). Logged after the read
 * succeeds; if the log cannot be written the read fails, so no summary is ever
 * shown unlogged (ADR-0017). Tenant-scoped client only.
 */
@Injectable()
export class PatientClinicalSummaryService {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly audit: AuditService,
  ) {}

  async getClinicalSummary({
    patientId,
    query,
  }: {
    patientId: string;
    query: ClinicalSummaryQuery;
  }): Promise<ClinicalSummaryResponse> {
    const patient = await this.db.patient.findUnique({
      where: { id: patientId },
      select: { id: true },
    });
    if (!patient) throw new DomainError('NOT_FOUND');
    const visibleStatus = query.includeEnteredInError
      ? {}
      : { status: { not: 'entered_in_error' as const } };
    const entryFilter = { where: { patientId, ...visibleStatus } };
    const [assessment, allergies, conditions, medications, historyEntries] =
      await Promise.all([
        this.db.patientAllergyAssessment.findFirst({ where: { patientId } }),
        this.db.patientAllergy.findMany({
          ...entryFilter,
          include: RECORDED_BY_RELATION,
        }),
        this.db.patientCondition.findMany({
          ...entryFilter,
          include: RECORDED_BY_RELATION,
        }),
        this.db.patientMedication.findMany({
          ...entryFilter,
          include: RECORDED_BY_RELATION,
        }),
        this.db.patientHistoryEntry.findMany({
          ...entryFilter,
          include: RECORDED_BY_RELATION,
        }),
      ]);
    const noKnownAllergiesAt = assessment?.noKnownAllergiesAt ?? null;
    const summary: ClinicalSummaryResponse = {
      patientId,
      allergyState: deriveAllergyState({
        activeAllergyCount: allergies.filter(
          (allergy) => allergy.status === 'active',
        ).length,
        noKnownAllergiesAt,
      }),
      noKnownAllergiesAt: noKnownAllergiesAt?.toISOString() ?? null,
      allergies: allergies.sort(compareAllergies).map(toAllergyResponse),
      conditions: conditions.sort(compareConditions).map(toConditionResponse),
      medications: medications
        .sort(compareMedications)
        .map(toMedicationResponse),
      history: historyEntries
        .sort(compareHistoryEntries)
        .map(toHistoryEntryResponse),
    };
    await this.audit.recordAuditEntry(this.db, {
      action: 'patient.clinical_summary_viewed',
      entityType: 'patient',
      entityId: patientId,
    });
    return summary;
  }
}
