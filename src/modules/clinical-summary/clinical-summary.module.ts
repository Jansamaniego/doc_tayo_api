import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { AllergiesController } from './allergies.controller.js';
import { PatientAllergiesService } from './allergies/patient-allergies.service.js';
import { ClinicalSummaryController } from './clinical-summary.controller.js';
import { ConditionsController } from './conditions.controller.js';
import { PatientConditionsService } from './conditions/patient-conditions.service.js';
import { ClinicalEntryWriter } from './entries/clinical-entry-writer.service.js';
import { HistoryEntriesController } from './history-entries.controller.js';
import { PatientHistoryEntriesService } from './history/patient-history-entries.service.js';
import { MedicationsController } from './medications.controller.js';
import { PatientMedicationsService } from './medications/patient-medications.service.js';
import { PatientClinicalSummaryService } from './summary/patient-clinical-summary.service.js';

/** The patient clinical summary (plans/04-clinical-history.md, sub-phase 5.4a). Medical records: clinical roles only. */
@Module({
  imports: [AuditModule],
  controllers: [
    ClinicalSummaryController,
    AllergiesController,
    ConditionsController,
    MedicationsController,
    HistoryEntriesController,
  ],
  providers: [
    ClinicalEntryWriter,
    PatientClinicalSummaryService,
    PatientAllergiesService,
    PatientConditionsService,
    PatientMedicationsService,
    PatientHistoryEntriesService,
  ],
  // Exported so the development seed records its sample histories through the real code.
  exports: [
    PatientAllergiesService,
    PatientConditionsService,
    PatientMedicationsService,
    PatientHistoryEntriesService,
  ],
})
export class ClinicalSummaryModule {}
