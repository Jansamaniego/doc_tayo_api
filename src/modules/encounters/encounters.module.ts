import { Module } from '@nestjs/common';
import { AppointmentsModule } from '../appointments/appointments.module.js';
import { AuditModule } from '../audit/audit.module.js';
import { MailModule } from '../mail/mail.module.js';
import { PractitionersModule } from '../practitioners/practitioners.module.js';
import { EncounterDiagnosesService } from './diagnoses/encounter-diagnoses.service.js';
import { EncounterDraftWriter } from './drafting/encounter-draft-writer.service.js';
import { EncounterDraftingService } from './drafting/encounter-drafting.service.js';
import { EncounterPrescriptionController } from './encounter-prescription.controller.js';
import { EncounterDiagnosesController } from './encounter-diagnoses.controller.js';
import { EncounterVitalSignsController } from './encounter-vital-signs.controller.js';
import { EncountersController } from './encounters.controller.js';
import { EncounterAmendmentsService } from './lifecycle/encounter-amendments.service.js';
import { EncounterSigningService } from './lifecycle/encounter-signing.service.js';
import { EncounterVoidingService } from './lifecycle/encounter-voiding.service.js';
import { PatientEncountersController } from './patient-encounters.controller.js';
import { PrescriptionTemplatePreviewController } from './prescription-template-preview.controller.js';
import { EncounterPrescriptionService } from './prescriptions/encounter-prescription.service.js';
import { PrescriptionIssuingService } from './prescriptions/prescription-issuing.service.js';
import { PrescriptionPrintService } from './prescriptions/prescription-print.service.js';
import { PrescriptionEmailDeliveryHandler } from './prescriptions/sharing/prescription-email-delivery.handler.js';
import { PrescriptionEmailService } from './prescriptions/sharing/prescription-email.service.js';
import { PrescriptionPdfService } from './prescriptions/sharing/prescription-pdf.service.js';
import { PrescriptionShareLinkService } from './prescriptions/sharing/prescription-share-link.service.js';
import { ShareLinkUrlService } from './prescriptions/sharing/share-link-url.service.js';
import { SharedPrescriptionService } from './prescriptions/sharing/shared-prescription.service.js';
import { EncounterQueriesService } from './records/encounter-queries.service.js';
import { EncounterStartService } from './starting/encounter-start.service.js';
import { EncounterVitalSignsService } from './vital-signs/encounter-vital-signs.service.js';

/** Consultations (plans/04-encounters.md) and their prescriptions (plans/04-prescriptions.md). Medical records: clinical roles only. */
@Module({
  imports: [AuditModule, AppointmentsModule, MailModule, PractitionersModule],
  controllers: [
    EncountersController,
    EncounterVitalSignsController,
    EncounterDiagnosesController,
    EncounterPrescriptionController,
    PrescriptionTemplatePreviewController,
    PatientEncountersController,
  ],
  providers: [
    EncounterStartService,
    EncounterDraftingService,
    EncounterVitalSignsService,
    EncounterDraftWriter,
    EncounterDiagnosesService,
    EncounterPrescriptionService,
    PrescriptionIssuingService,
    PrescriptionPrintService,
    PrescriptionPdfService,
    PrescriptionEmailService,
    PrescriptionEmailDeliveryHandler,
    ShareLinkUrlService,
    PrescriptionShareLinkService,
    SharedPrescriptionService,
    EncounterSigningService,
    EncounterAmendmentsService,
    EncounterVoidingService,
    EncounterQueriesService,
  ],
  // For the public share-link routes (`public-prescriptions`).
  exports: [ShareLinkUrlService, SharedPrescriptionService],
})
export class EncountersModule {}
