import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { updateWithVersion } from '../../../common/versioning/update-with-version.js';
import { RequestContext } from '../../../context/request-context.js';
import {
  type TenantTransaction,
  TenantPrismaService,
} from '../../../prisma/tenant-prisma.service.js';
import { type AuditEntry, AuditService } from '../../audit/audit.service.js';
import {
  assertPatientWritable,
  assertStatusChangeAllowed,
  type ClinicalEntryKind,
} from './clinical-entry.policy.js';

interface PatientWriteOutcome<Result> {
  result: Result;
  auditEntry: AuditEntry;
}

interface StatusChangeableEntry {
  status: string;
  version: number;
}

/**
 * What every clinical summary write shares (plans/04-clinical-history §5.2,
 * §6, §7): one transaction that finds the patient in this clinic, refuses an
 * archived one, makes the change and writes its audit row. Tenant-scoped
 * client only.
 */
@Injectable()
export class ClinicalEntryWriter {
  constructor(
    private readonly db: TenantPrismaService,
    private readonly context: RequestContext,
    private readonly audit: AuditService,
    private readonly clock: Clock,
  ) {}

  /** `createdAt` and `updatedAt` of a new entry from the app's clock, as signing and amendment times are. */
  recordingTimes(): { createdAt: Date; updatedAt: Date } {
    const now = this.clock.now();
    return { createdAt: now, updatedAt: now };
  }

  writeForPatient<Result>({
    patientId,
    write,
  }: {
    patientId: string;
    write: (
      tx: TenantTransaction,
      actingMembershipId: string,
    ) => Promise<PatientWriteOutcome<Result>>;
  }): Promise<Result> {
    const actingMembershipId = this.context.membershipId;
    if (!actingMembershipId) {
      throw new Error('No membership in the request context.');
    }
    return this.db.$transaction(async (tx) => {
      const patient = await tx.patient.findUnique({
        where: { id: patientId },
        select: { archivedAt: true },
      });
      if (!patient) throw new DomainError('NOT_FOUND');
      assertPatientWritable(patient);
      const { result, auditEntry } = await write(tx, actingMembershipId);
      await this.audit.recordAuditEntry(tx, auditEntry);
      return result;
    });
  }

  /**
   * A lifecycle change (inactivate, resolve, stop, entered in error): the
   * entry must belong to this patient (another patient's id is NOT_FOUND),
   * come from an allowed status, and still be at the version the caller read.
   * Only lifecycle columns change: the database refuses anything else (ADR-0020).
   */
  changeEntryStatus<Entry extends StatusChangeableEntry>({
    patientId,
    entryId,
    entryKind,
    newStatus,
    expectedVersion,
    findEntry,
    assertEntryChangeAllowed,
    updateMatching,
    auditEntry,
  }: {
    patientId: string;
    entryId: string;
    entryKind: ClinicalEntryKind;
    newStatus: string;
    expectedVersion: number;
    /** The entry of this patient, with its author, or null. */
    findEntry: (tx: TenantTransaction) => Promise<Entry | null>;
    /** A further rule on the current entry, e.g. a stop date not before the start. */
    assertEntryChangeAllowed?: (currentEntry: Entry) => void;
    /** Updates the lifecycle columns where `{ id, version }` match, incrementing `version`. */
    updateMatching: (
      tx: TenantTransaction,
      {
        where,
        actingMembershipId,
      }: {
        where: { id: string; version: number };
        actingMembershipId: string;
      },
    ) => Promise<{ count: number }>;
    auditEntry: Omit<AuditEntry, 'entityId'>;
  }): Promise<Entry> {
    return this.writeForPatient({
      patientId,
      write: async (tx, actingMembershipId) => {
        const currentEntry = await findEntry(tx);
        if (!currentEntry) throw new DomainError('NOT_FOUND');
        assertStatusChangeAllowed({
          entryKind,
          currentStatus: currentEntry.status,
          newStatus,
        });
        assertEntryChangeAllowed?.(currentEntry);
        const changedEntry = await updateWithVersion({
          id: entryId,
          expectedVersion,
          updateMatching: (where) =>
            updateMatching(tx, { where, actingMembershipId }),
          findCurrent: () => findEntry(tx),
        });
        return {
          result: changedEntry,
          auditEntry: { ...auditEntry, entityId: entryId },
        };
      },
    });
  }
}
