import { ApiExtraModels, ApiProperty, getSchemaPath } from '@nestjs/swagger';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { MAX_SIGNATURE_BYTES } from '../signatures/signature-image.js';

/** 200 KB as base64, with room for a `data:image/png;base64,` prefix. */
const MAX_IMAGE_BASE64_LENGTH = Math.ceil(MAX_SIGNATURE_BYTES / 3) * 4 + 32;

export class ReplaceSignatureDto {
  @ApiProperty({
    maxLength: MAX_IMAGE_BASE64_LENGTH,
    description:
      "A PNG of the doctor's handwritten signature, base64 or a `data:image/png;base64,` URL (what `canvas.toDataURL()` gives). At most 200 KB; 100-2 000 px wide, 30-1 000 px high; a transparent background prints best.",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(MAX_IMAGE_BASE64_LENGTH)
  imageBase64!: string;

  @ApiProperty({
    writeOnly: true,
    description:
      "The doctor's own password, again: a stored signature is placed on prescriptions.",
  })
  @IsString()
  @MinLength(1)
  @MaxLength(1024)
  currentPassword!: string;
}

export class SignatureResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({
    example: 'data:image/png;base64,iVBORw0KGgo...',
    description: 'The image inline, for an `<img src>`.',
  })
  imageDataUrl!: string;
  @ApiProperty({ example: 'image/png' }) contentType!: string;
  @ApiProperty() widthPx!: number;
  @ApiProperty() heightPx!: number;
  @ApiProperty({ format: 'date-time' }) uploadedAt!: string;
}

@ApiExtraModels(SignatureResponse)
export class SignatureEnvelope {
  // Spelled out: `type` plus `nullable` is emitted as a bare `object` with an `allOf`.
  @ApiProperty({
    nullable: true,
    allOf: [{ $ref: getSchemaPath(SignatureResponse) }],
    description: '`null` when the doctor has no signature stored.',
  })
  data!: SignatureResponse | null;
}

export class RemovedSignatureEnvelope {
  @ApiProperty({
    type: String,
    nullable: true,
    enum: [null],
    description: 'Always `null`: the signature is no longer in use.',
  })
  data!: null;
}
