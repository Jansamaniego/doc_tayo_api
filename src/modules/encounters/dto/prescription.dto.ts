import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  ValidateNested,
} from 'class-validator';
import { NormalizeEmail } from '../../../common/validation/email.decorator.js';
import {
  BlankToNull,
  Trim,
  TrimToNull,
} from '../../../common/validation/trim.js';

/** The same limits are check constraints in the migration `prescriptions`. */
export const MAX_PRESCRIPTION_ITEMS = 30;
const MAX_NAME_LENGTH = 200;
const MAX_SHORT_TEXT_LENGTH = 50;
const MAX_INSTRUCTIONS_LENGTH = 500;
const MAX_DURATION_LENGTH = 100;
const MAX_PRESCRIPTION_NOTES_LENGTH = 1_000;

export class PrescriptionItemDto {
  @ApiProperty({
    maxLength: MAX_NAME_LENGTH,
    example: 'Amoxicillin',
    description: 'Required (Generics Act); printed above the brand.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_NAME_LENGTH)
  genericName!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_NAME_LENGTH,
    example: 'Amoxil',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_NAME_LENGTH)
  brandName?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_SHORT_TEXT_LENGTH,
    example: '500 mg',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SHORT_TEXT_LENGTH)
  strength?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_SHORT_TEXT_LENGTH,
    example: 'capsule',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SHORT_TEXT_LENGTH)
  dosageForm?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_SHORT_TEXT_LENGTH,
    example: '#21',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_SHORT_TEXT_LENGTH)
  quantity?: string | null;

  @ApiProperty({
    maxLength: MAX_INSTRUCTIONS_LENGTH,
    example: 'One capsule three times a day',
    description: 'The "sig": how to take it.',
  })
  @Trim()
  @IsString()
  @IsNotEmpty()
  @MaxLength(MAX_INSTRUCTIONS_LENGTH)
  instructions!: string;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_DURATION_LENGTH,
    example: '7 days',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_DURATION_LENGTH)
  duration?: string | null;
}

/** The whole prescription: it replaces the previous list and notes. */
export class SavePrescriptionDto {
  @ApiProperty({
    type: [PrescriptionItemDto],
    minItems: 1,
    maxItems: MAX_PRESCRIPTION_ITEMS,
    description:
      'In the order to print. Replaces the previous list; to have no prescription, remove it instead.',
  })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_PRESCRIPTION_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => PrescriptionItemDto)
  items!: PrescriptionItemDto[];

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_PRESCRIPTION_NOTES_LENGTH,
    description:
      'Printed below the items (e.g. a follow-up date). Saved as typed; blank or left out becomes `null`.',
  })
  @BlankToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PRESCRIPTION_NOTES_LENGTH)
  notes?: string | null;
}

export class PrescriptionItemResponse {
  @ApiProperty({ minimum: 1, maximum: MAX_PRESCRIPTION_ITEMS })
  position!: number;
  @ApiProperty() genericName!: string;
  @ApiProperty({ type: String, nullable: true }) brandName!: string | null;
  @ApiProperty({ type: String, nullable: true }) strength!: string | null;
  @ApiProperty({ type: String, nullable: true }) dosageForm!: string | null;
  @ApiProperty({ type: String, nullable: true }) quantity!: string | null;
  @ApiProperty() instructions!: string;
  @ApiProperty({ type: String, nullable: true }) duration!: string | null;
}

export class PrescriptionResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ type: [PrescriptionItemResponse] })
  items!: PrescriptionItemResponse[];
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    example: 'RX-000123',
    description: 'Given when the consultation is signed; `null` while draft.',
  })
  prescriptionNumber!: string | null;
  @ApiProperty({
    type: String,
    format: 'date-time',
    nullable: true,
    description: 'The signing time; `null` while draft.',
  })
  issuedAt!: string | null;
}

const PAPER_SIZES = ['half_letter', 'a5', 'letter', 'a4'] as const;
const SEXES = ['female', 'male', 'unknown'] as const;
const SIGNATURE_LINES = ['embedded', 'wet', 'none'] as const;

export class PrescriptionTemplatePreviewQuery {
  @ApiProperty({
    format: 'uuid',
    description:
      'The branch whose address, phone and the doctor’s hours to show.',
  })
  @IsUUID()
  branchId!: string;
}

export class PrintHeaderResponse {
  @ApiProperty() clinicName!: string;
  @ApiProperty() branchName!: string;
  @ApiProperty({ type: String, nullable: true }) branchAddress!: string | null;
  @ApiProperty({
    type: String,
    nullable: true,
    description: "The branch's phone when it has one, else the clinic's.",
  })
  contactPhone!: string | null;
  @ApiProperty({ type: String, nullable: true }) contactEmail!: string | null;
  @ApiProperty() prescriberName!: string;
  @ApiProperty({ type: String, nullable: true })
  specialization!: string | null;
  @ApiProperty({ type: [String], description: 'From the doctor’s template.' })
  headerLines!: string[];
  @ApiProperty({
    type: [String],
    example: ['Mon–Fri 9:00 AM–12:00 PM'],
    description:
      'The doctor’s hours at the branch, when the template shows them.',
  })
  clinicHoursLines!: string[];
}

export class PrintPatientResponse {
  @ApiProperty() fullName!: string;
  @ApiProperty({ type: Number, nullable: true }) ageYears!: number | null;
  @ApiProperty({ enum: SEXES }) sex!: (typeof SEXES)[number];
  @ApiProperty({ type: String, nullable: true }) address!: string | null;
  @ApiProperty({
    example: '2026-12-07',
    description:
      "The issue date, or today for a draft or a specimen, in the branch's zone.",
  })
  date!: string;
}

/** The doctor's stored signature, inline (sub-phase 5.5c). */
export class PrintSignatureResponse {
  @ApiProperty({ example: 'data:image/png;base64,iVBORw0KGgo...' })
  imageDataUrl!: string;
  @ApiProperty() widthPx!: number;
  @ApiProperty() heightPx!: number;
}

@ApiExtraModels(PrintSignatureResponse)
export class PrintFooterResponse {
  @ApiProperty() prescriberName!: string;
  @ApiProperty({ type: String, nullable: true })
  prcLicenseNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) ptrNumber!: string | null;
  @ApiProperty({ type: String, nullable: true }) footerNote!: string | null;
  // Spelled out: `type` plus `nullable` is emitted as a bare `object` with an `allOf`.
  @ApiProperty({
    nullable: true,
    allOf: [{ $ref: getSchemaPath(PrintSignatureResponse) }],
    description:
      'The stored signature the prescription was issued with (`signatureLine: embedded`); `null` otherwise. Never on a draft or a specimen.',
  })
  signature!: PrintSignatureResponse | null;
  @ApiProperty({
    enum: SIGNATURE_LINES,
    description:
      "`embedded`: print `signature` above the doctor's name. `wet`: print a line for the doctor to sign by hand (their template asks for it, or the prescription was issued before stored signatures). `none`: a draft or a specimen, never a valid prescription; print it marked as such.",
  })
  signatureLine!: (typeof SIGNATURE_LINES)[number];
}

/** Everything needed to lay out and print a prescription: data, not HTML. */
export class PrescriptionPrintDocumentResponse {
  @ApiProperty({ description: 'An unsigned consultation’s prescription.' })
  isDraft!: boolean;
  @ApiProperty({
    description: 'The template preview, with an invented patient.',
  })
  isSpecimen!: boolean;
  @ApiProperty({ enum: PAPER_SIZES }) paperSize!: (typeof PAPER_SIZES)[number];
  @ApiProperty({ type: String, nullable: true, example: 'RX-000123' })
  prescriptionNumber!: string | null;
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  issuedAt!: string | null;
  @ApiProperty({ type: PrintHeaderResponse }) header!: PrintHeaderResponse;
  @ApiProperty({ type: PrintPatientResponse }) patient!: PrintPatientResponse;
  @ApiProperty({
    type: [PrescriptionItemResponse],
    description: 'In print order: the generic name above the brand.',
  })
  items!: PrescriptionItemResponse[];
  @ApiProperty({ type: String, nullable: true }) notes!: string | null;
  @ApiProperty({ type: PrintFooterResponse }) footer!: PrintFooterResponse;
  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'The issued prescription\'s active share link, to print as a "scan to verify" QR; null without one, and on a draft or specimen.',
  })
  verificationUrl!: string | null;
}

export class PrescriptionPrintDocumentEnvelope {
  @ApiProperty({ type: PrescriptionPrintDocumentResponse })
  data!: PrescriptionPrintDocumentResponse;
}

const MAX_EMAIL_LENGTH = 254;
const MAX_PERSONAL_MESSAGE_LENGTH = 500;

/** `POST /encounters/:encounterId/prescription/email` (plans/04-prescription-sharing §6.2). */
export class EmailPrescriptionDto {
  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_EMAIL_LENGTH,
    description:
      "Where to send it. Defaults to the patient's email; another address (a parent or carer) is allowed and recorded.",
  })
  @NormalizeEmail()
  @IsOptional()
  @IsEmail()
  @MaxLength(MAX_EMAIL_LENGTH)
  to?: string | null;

  @ApiPropertyOptional({
    type: String,
    nullable: true,
    maxLength: MAX_PERSONAL_MESSAGE_LENGTH,
    description: 'A short note shown above the standard text.',
  })
  @TrimToNull()
  @IsOptional()
  @IsString()
  @MaxLength(MAX_PERSONAL_MESSAGE_LENGTH)
  message?: string | null;
}

export class PrescriptionEmailQueuedResponse {
  @ApiProperty({ format: 'date-time' }) queuedAt!: string;
  @ApiProperty({ description: 'The address it was queued for.' }) to!: string;
}

export class PrescriptionEmailQueuedEnvelope {
  @ApiProperty({ type: PrescriptionEmailQueuedResponse })
  data!: PrescriptionEmailQueuedResponse;
}

export class PrescriptionShareLinkResponse {
  @ApiProperty({
    description:
      'Opens the prescription without signing in, until it expires or is revoked. Share it as text; never log it.',
  })
  url!: string;
  @ApiProperty({ format: 'date-time' }) createdAt!: string;
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
}

export class PrescriptionShareLinkEnvelope {
  @ApiProperty({ type: PrescriptionShareLinkResponse })
  data!: PrescriptionShareLinkResponse;
}

@ApiExtraModels(PrescriptionShareLinkResponse)
export class OptionalPrescriptionShareLinkEnvelope {
  // Spelled out: `type` plus `nullable` is emitted as a bare `object` with an `allOf`.
  @ApiProperty({
    nullable: true,
    allOf: [{ $ref: getSchemaPath(PrescriptionShareLinkResponse) }],
    description: '`null` when the prescription has no active link.',
  })
  data!: PrescriptionShareLinkResponse | null;
}

export class RevokedPrescriptionShareLinkEnvelope {
  @ApiProperty({
    type: String,
    nullable: true,
    enum: [null],
    description: 'Always `null`: the link no longer opens.',
  })
  data!: null;
}

export class SharedPrescriptionResponse {
  @ApiProperty({ enum: ['valid'] }) status!: 'valid';
  @ApiProperty({ format: 'date-time' }) expiresAt!: string;
  @ApiProperty({ type: PrescriptionPrintDocumentResponse })
  prescription!: PrescriptionPrintDocumentResponse;
}

export class SharedPrescriptionEnvelope {
  @ApiProperty({ type: SharedPrescriptionResponse })
  data!: SharedPrescriptionResponse;
}
