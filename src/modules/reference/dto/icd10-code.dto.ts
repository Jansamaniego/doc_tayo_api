import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength, MinLength } from 'class-validator';
import { Trim } from '../../../common/validation/trim.js';

export class SearchIcd10CodesQuery {
  @ApiProperty({
    minLength: 2,
    maxLength: 100,
    example: 'j06',
    description:
      'The start of a code, with or without its dot (`j06`, `J069`), or words of a description (`dengue`, `upper respiratory`; typing errors tolerated).',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MinLength(2)
  @MaxLength(100)
  q!: string;
}

export class Icd10CodeResponse {
  @ApiProperty({
    example: 'J06.9',
    description:
      'With its dot, in capitals: send it as a diagnosis `icd10Code`.',
  })
  code!: string;
  @ApiProperty({ example: 'Acute upper respiratory infection, unspecified' })
  description!: string;
  @ApiProperty({
    description:
      '`false` for a heading that has more specific codes below it (`J06`); prefer a complete code.',
  })
  isComplete!: boolean;
}

export class Icd10CodeListEnvelope {
  @ApiProperty({
    type: [Icd10CodeResponse],
    description: 'At most 20, best first.',
  })
  data!: Icd10CodeResponse[];
}
