import { Module } from '@nestjs/common';
import { AuditModule } from '../audit/audit.module.js';
import { PatientsController } from './patients.controller.js';
import { PatientRecordsService } from './records/patient-records.service.js';
import { PatientRegistrationService } from './registration/patient-registration.service.js';
import { PatientSearchService } from './search/patient-search.service.js';

@Module({
  imports: [AuditModule],
  controllers: [PatientsController],
  providers: [
    PatientRegistrationService,
    PatientRecordsService,
    PatientSearchService,
  ],
  // Exported so the development seed registers its sample patients through the real code.
  exports: [PatientRegistrationService, PatientRecordsService],
})
export class PatientsModule {}
