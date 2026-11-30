import { Module } from '@nestjs/common';
import { AppointmentsModule } from '../appointments/appointments.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { EncounterDiagnosesService } from './diagnoses/encounter-diagnoses.service.js';
import { EncounterDraftingService } from './drafting/encounter-drafting.service.js';
import { EncounterDiagnosesController } from './encounter-diagnoses.controller.js';
import { EncounterVitalSignsController } from './encounter-vital-signs.controller.js';
import { EncountersController } from './encounters.controller.js';
import { EncounterAmendmentsService } from './lifecycle/encounter-amendments.service.js';
import { EncounterSigningService } from './lifecycle/encounter-signing.service.js';
import { EncounterVoidingService } from './lifecycle/encounter-voiding.service.js';
import { PatientEncountersController } from './patient-encounters.controller.js';
import { EncounterQueriesService } from './records/encounter-queries.service.js';
import { EncounterStartService } from './starting/encounter-start.service.js';
import { EncounterVitalSignsService } from './vital-signs/encounter-vital-signs.service.js';

/** Consultations (plans/04-encounters.md). Medical records: clinical roles only. */
@Module({
  imports: [AuditModule, AppointmentsModule],
  controllers: [
    EncountersController,
    EncounterVitalSignsController,
    EncounterDiagnosesController,
    PatientEncountersController,
  ],
  providers: [
    EncounterStartService,
    EncounterDraftingService,
    EncounterVitalSignsService,
    EncounterDiagnosesService,
    EncounterSigningService,
    EncounterAmendmentsService,
    EncounterVoidingService,
    EncounterQueriesService,
  ],
})
export class EncountersModule {}
