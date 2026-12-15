import { ApiProperty } from '@nestjs/swagger';
import { AllergyResponse, AllergyStateResponse } from './allergy.dto.js';
import { ConditionResponse } from './condition.dto.js';
import { HistoryEntryResponse } from './history-entry.dto.js';
import { MedicationResponse } from './medication.dto.js';

export class ClinicalSummaryResponse extends AllergyStateResponse {
  @ApiProperty({
    type: [AllergyResponse],
    description: 'Active first, most severe first, then newest first.',
  })
  allergies!: AllergyResponse[];
  @ApiProperty({
    type: [ConditionResponse],
    description: 'Active first, then resolved; newest first.',
  })
  conditions!: ConditionResponse[];
  @ApiProperty({
    type: [MedicationResponse],
    description: 'Current first, then stopped; newest first.',
  })
  medications!: MedicationResponse[];
  @ApiProperty({
    type: [HistoryEntryResponse],
    description:
      'By category (surgery, hospitalisation, family, social, other), then by date, newest first.',
  })
  history!: HistoryEntryResponse[];
}

export class ClinicalSummaryEnvelope {
  @ApiProperty({ type: ClinicalSummaryResponse })
  data!: ClinicalSummaryResponse;
}
