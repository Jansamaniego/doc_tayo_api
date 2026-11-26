import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsOptional,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { PageMetaResponse } from '../../../common/dto/page-meta.dto.js';
import {
  DEFAULT_PAGE_SIZE,
  MAX_PAGE_SIZE,
} from '../../../common/dto/pagination.js';

export class ListDirectoryQuery {
  @ApiPropertyOptional({
    format: 'uuid',
    description: 'Only active practitioners with a schedule at this branch.',
  })
  @IsOptional()
  @IsUUID()
  branchId?: string;

  @ApiPropertyOptional({
    default: false,
    description: 'Only members with an active practitioner profile.',
  })
  @Transform(({ value }: { value: unknown }) =>
    value === 'true' ? true : value === 'false' ? false : value,
  )
  @IsOptional()
  @IsBoolean()
  practitionersOnly?: boolean;

  @ApiPropertyOptional({ minimum: 1, default: 1 })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  page: number = 1;

  @ApiPropertyOptional({
    minimum: 1,
    maximum: MAX_PAGE_SIZE,
    default: DEFAULT_PAGE_SIZE,
  })
  @Type(() => Number)
  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(MAX_PAGE_SIZE)
  pageSize: number = DEFAULT_PAGE_SIZE;
}

export class DirectoryRoleResponse {
  @ApiProperty({ example: 'doctor' }) key!: string;
  @ApiProperty({ example: 'Doctor' }) name!: string;
}

export class DirectoryPractitionerResponse {
  @ApiProperty({ format: 'uuid' }) profileId!: string;
  @ApiProperty() displayName!: string;
  @ApiProperty({ type: String, nullable: true }) specialization!: string | null;
  @ApiProperty({ description: 'Offer only active practitioners for booking.' })
  isActive!: boolean;
}

/** No e-mail address and no account id: a picker does not need them. */
@ApiExtraModels(DirectoryPractitionerResponse)
export class DirectoryEntryResponse {
  @ApiProperty({ format: 'uuid' }) membershipId!: string;
  @ApiProperty() fullName!: string;
  @ApiProperty({ type: String, nullable: true }) jobTitle!: string | null;
  @ApiProperty({ type: [DirectoryRoleResponse] })
  roles!: DirectoryRoleResponse[];
  // Spelled out: `type` plus `nullable` is emitted as a bare `object` with an `allOf`.
  @ApiProperty({
    nullable: true,
    allOf: [{ $ref: getSchemaPath(DirectoryPractitionerResponse) }],
  })
  practitioner!: DirectoryPractitionerResponse | null;
}

export class DirectoryListEnvelope {
  @ApiProperty({ type: [DirectoryEntryResponse] })
  data!: DirectoryEntryResponse[];
  @ApiProperty({ type: PageMetaResponse }) meta!: PageMetaResponse;
}
