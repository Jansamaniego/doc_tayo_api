import { DomainError } from '../../../common/errors/domain-error.js';
import {
  assertPatientWritable,
  assertStatusChangeAllowed,
  type ClinicalEntryKind,
} from './clinical-entry.policy.js';

const codeOf = (action: () => void): string | undefined => {
  try {
    action();
    return undefined;
  } catch (error) {
    if (error instanceof DomainError) return error.code;
    throw error;
  }
};

describe('clinical entry policy (plans/04-clinical-history §5.2, §6)', () => {
  describe('assertPatientWritable', () => {
    it('allows a patient who is not archived', () => {
      expect(codeOf(() => assertPatientWritable({ archivedAt: null }))).toBe(
        undefined,
      );
    });

    it('refuses an archived patient with PATIENT_ARCHIVED and its own message', () => {
      let thrown: unknown;
      try {
        assertPatientWritable({ archivedAt: new Date() });
      } catch (error) {
        thrown = error;
      }
      expect(thrown).toBeInstanceOf(DomainError);
      expect((thrown as DomainError).code).toBe('PATIENT_ARCHIVED');
      expect((thrown as DomainError).message).toBe(
        'This patient record is archived. Restore it before changing it.',
      );
    });
  });

  describe('assertStatusChangeAllowed', () => {
    const allowed: [ClinicalEntryKind, string, string][] = [
      ['allergy', 'active', 'inactive'],
      ['allergy', 'active', 'entered_in_error'],
      ['allergy', 'inactive', 'entered_in_error'],
      ['condition', 'active', 'resolved'],
      ['condition', 'active', 'entered_in_error'],
      ['condition', 'resolved', 'entered_in_error'],
      ['medication', 'current', 'stopped'],
      ['medication', 'current', 'entered_in_error'],
      ['medication', 'stopped', 'entered_in_error'],
      ['historyEntry', 'recorded', 'entered_in_error'],
    ];
    it.each(allowed)('%s: %s -> %s is allowed', (entryKind, from, to) => {
      expect(
        codeOf(() =>
          assertStatusChangeAllowed({
            entryKind,
            currentStatus: from,
            newStatus: to,
          }),
        ),
      ).toBe(undefined);
    });

    const refused: [ClinicalEntryKind, string, string][] = [
      ['allergy', 'inactive', 'inactive'],
      ['allergy', 'entered_in_error', 'inactive'],
      ['allergy', 'entered_in_error', 'entered_in_error'],
      ['condition', 'resolved', 'resolved'],
      ['condition', 'entered_in_error', 'resolved'],
      ['condition', 'entered_in_error', 'entered_in_error'],
      ['medication', 'stopped', 'stopped'],
      ['medication', 'entered_in_error', 'stopped'],
      ['historyEntry', 'entered_in_error', 'entered_in_error'],
    ];
    it.each(refused)('%s: %s -> %s is CONFLICT', (entryKind, from, to) => {
      expect(
        codeOf(() =>
          assertStatusChangeAllowed({
            entryKind,
            currentStatus: from,
            newStatus: to,
          }),
        ),
      ).toBe('CONFLICT');
    });
  });
});
