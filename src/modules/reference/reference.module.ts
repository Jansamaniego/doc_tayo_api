import { Module } from '@nestjs/common';
import { Icd10CodesController } from './icd10-codes.controller.js';
import { Icd10CodeSearchService } from './icd10/icd10-code-search.service.js';

/** Global reference data shared by every clinic: the ICD-10 code list. */
@Module({
  controllers: [Icd10CodesController],
  providers: [Icd10CodeSearchService],
})
export class ReferenceModule {}
