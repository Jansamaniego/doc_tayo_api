import { Injectable } from '@nestjs/common';
import { DomainError } from '../../../common/errors/domain-error.js';
import { RequestContext } from '../../../context/request-context.js';
import type {
  PrescriptionItemDto,
  SavePrescriptionDto,
} from '../dto/prescription.dto.js';
import { EncounterDraftWriter } from '../drafting/encounter-draft-writer.service.js';

/** The item columns, in the order the doctor wrote them (position 1, 2, ...). */
function toItemColumns(items: PrescriptionItemDto[]) {
  return items.map((item, index) => ({
    position: index + 1,
    genericName: item.genericName,
    brandName: item.brandName ?? null,
    strength: item.strength ?? null,
    dosageForm: item.dosageForm ?? null,
    quantity: item.quantity ?? null,
    instructions: item.instructions,
    duration: item.duration ?? null,
  }));
}

/**
 * The prescription of a draft consultation (plans/04-prescriptions §5.3): saved
 * whole, or removed. It is numbered and its snapshot written only when the
 * consultation is signed. Tenant-scoped client only.
 */
@Injectable()
export class EncounterPrescriptionService {
  constructor(
    private readonly context: RequestContext,
    private readonly draftWriter: EncounterDraftWriter,
  ) {}

  /** Replaces the items and the notes; creates the prescription on the first save. */
  savePrescription({
    encounterId,
    dto,
  }: {
    encounterId: string;
    dto: SavePrescriptionDto;
  }) {
    return this.draftWriter.writeToDraft({
      encounterId,
      change: async (tx, actingMembershipId) => {
        const tenantId = this.context.requireTenant();
        const requestedItems = toItemColumns(dto.items);
        const requestedNotes = dto.notes ?? null;
        const currentPrescription = await tx.prescription.findFirst({
          where: { encounterId },
          include: { items: { orderBy: { position: 'asc' } } },
        });
        const currentItems =
          currentPrescription?.items.map((item) => ({
            position: item.position,
            genericName: item.genericName,
            brandName: item.brandName,
            strength: item.strength,
            dosageForm: item.dosageForm,
            quantity: item.quantity,
            instructions: item.instructions,
            duration: item.duration,
          })) ?? [];
        const haveItemsChanged =
          JSON.stringify(currentItems) !== JSON.stringify(requestedItems);
        const haveNotesChanged =
          (currentPrescription?.notes ?? null) !== requestedNotes;
        if (!haveItemsChanged && !haveNotesChanged) return undefined;

        const prescription = currentPrescription
          ? await tx.prescription.update({
              where: { id: currentPrescription.id },
              data: {
                notes: requestedNotes,
                updatedByMembershipId: actingMembershipId,
              },
            })
          : await tx.prescription.create({
              data: {
                tenantId,
                encounterId,
                notes: requestedNotes,
                createdByMembershipId: actingMembershipId,
                updatedByMembershipId: actingMembershipId,
              },
            });
        if (haveItemsChanged) {
          await tx.prescriptionItem.deleteMany({
            where: { prescriptionId: prescription.id },
          });
          await tx.prescriptionItem.createMany({
            data: requestedItems.map((item) => ({
              ...item,
              tenantId,
              prescriptionId: prescription.id,
            })),
          });
        }
        const changedFields: string[] = [];
        if (haveItemsChanged) changedFields.push('items');
        if (haveNotesChanged) changedFields.push('notes');
        return { action: 'encounter.prescription_saved', changedFields };
      },
    });
  }

  /** Only while draft; a consultation without a prescription is NOT_FOUND. */
  removePrescription(encounterId: string) {
    return this.draftWriter.writeToDraft({
      encounterId,
      change: async (tx) => {
        const removedPrescription = await tx.prescription.findFirst({
          where: { encounterId },
        });
        if (!removedPrescription) throw new DomainError('NOT_FOUND');
        await tx.prescriptionItem.deleteMany({
          where: { prescriptionId: removedPrescription.id },
        });
        await tx.prescription.delete({
          where: { id: removedPrescription.id },
        });
        const changedFields = ['items'];
        if (removedPrescription.notes !== null) changedFields.push('notes');
        return { action: 'encounter.prescription_removed', changedFields };
      },
    });
  }
}
