import { DomainError } from '../../../common/errors/domain-error.js';

/** The four sections of the clinical summary (plans/04-clinical-history §4). */
export type ClinicalEntryKind =
  'allergy' | 'condition' | 'medication' | 'historyEntry';

/** Each section holds at most this many entries per patient, so the summary is never paginated (H7). */
export const MAX_ENTRIES_PER_SECTION = 200;

/** For each section: new status -> the statuses it may be reached from. Nothing leaves `entered_in_error`. */
const ALLOWED_STATUS_CHANGES: Record<
  ClinicalEntryKind,
  Record<string, readonly string[]>
> = {
  allergy: {
    inactive: ['active'],
    entered_in_error: ['active', 'inactive'],
  },
  condition: {
    resolved: ['active'],
    entered_in_error: ['active', 'resolved'],
  },
  medication: {
    stopped: ['current'],
    entered_in_error: ['current', 'stopped'],
  },
  historyEntry: {
    entered_in_error: ['recorded'],
  },
};

/** Writes are refused for an archived patient; the summary stays readable. */
export function assertPatientWritable(patient: {
  archivedAt: Date | null;
}): void {
  if (patient.archivedAt) {
    throw new DomainError('PATIENT_ARCHIVED', {
      message:
        'This patient record is archived. Restore it before changing it.',
    });
  }
}

/** A lifecycle change from the wrong status (resolve a resolved condition, change an entry in error) is CONFLICT. */
export function assertStatusChangeAllowed({
  entryKind,
  currentStatus,
  newStatus,
}: {
  entryKind: ClinicalEntryKind;
  currentStatus: string;
  newStatus: string;
}): void {
  const allowedFromStatuses = ALLOWED_STATUS_CHANGES[entryKind][newStatus];
  if (!allowedFromStatuses?.includes(currentStatus)) {
    throw new DomainError('CONFLICT');
  }
}

/** The 201st entry of a section is CONFLICT (H7). Entries in error count: they are still stored. */
export function assertSectionHasRoom(existingEntryCount: number): void {
  if (existingEntryCount >= MAX_ENTRIES_PER_SECTION) {
    throw new DomainError('CONFLICT');
  }
}
