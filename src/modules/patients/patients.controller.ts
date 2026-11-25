import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiForbiddenResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import {
  ArchivePatientDto,
  CreatePatientDto,
  ListPatientsQuery,
  PatientEnvelope,
  PatientIdParams,
  PatientListEnvelope,
  PossibleDuplicatesEnvelope,
  PossibleDuplicatesQuery,
  UnarchivePatientDto,
  UpdatePatientDto,
  toPatientResponse,
} from './dto/patient.dto.js';
import { PatientRegistrationService } from './registration/patient-registration.service.js';
import { PatientRecordsService } from './records/patient-records.service.js';
import { PatientSearchService } from './search/patient-search.service.js';

const VERSION_CONFLICT_NOTE =
  'VERSION_CONFLICT: someone saved first; reload the patient and try again.';

@ApiTags('patients')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'patients', version: '1' })
export class PatientsController {
  constructor(
    private readonly registration: PatientRegistrationService,
    private readonly records: PatientRecordsService,
    private readonly search: PatientSearchService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.PATIENTS_READ)
  @ApiOperation({
    summary: 'List or search patients',
    description:
      'Without `q`, by last name. `q` is a patient number, a phone number or a name. Responses are never cached.',
  })
  @ApiOkResponse({ type: PatientListEnvelope })
  async list(@Query() query: ListPatientsQuery) {
    const { patientRows, meta } = await this.search.listPatients(query);
    return { data: patientRows.map(toPatientResponse), meta };
  }

  // Declared before `:patientId` so "possible-duplicates" is not read as an id.
  @Get('possible-duplicates')
  @RequirePermissions(PERMISSIONS.PATIENTS_READ)
  @ApiOperation({
    summary: 'Existing patients a new registration may duplicate',
    description:
      'Up to 5 candidates: the same phone, or a similar name with the same birth date. Never blocks registration.',
  })
  @ApiOkResponse({ type: PossibleDuplicatesEnvelope })
  async findPossibleDuplicates(@Query() query: PossibleDuplicatesQuery) {
    const candidates = await this.search.findPossibleDuplicates(query);
    return {
      data: candidates.map(({ reason, patientRow }) => ({
        reason,
        patient: toPatientResponse(patientRow),
      })),
    };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.PATIENTS_MANAGE)
  @ApiOperation({
    summary: 'Register a patient',
    description:
      'Assigns the next patient number of the clinic. Send an `Idempotency-Key` so a double tap does not register twice.',
  })
  @ApiCreatedResponse({ type: PatientEnvelope })
  async register(@Body() dto: CreatePatientDto) {
    return {
      data: toPatientResponse(await this.registration.registerPatient(dto)),
    };
  }

  @Get(':patientId')
  @RequirePermissions(PERMISSIONS.PATIENTS_READ)
  @ApiOkResponse({ type: PatientEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's patient).",
  })
  async get(@Param() params: PatientIdParams) {
    return {
      data: toPatientResponse(await this.records.getPatient(params.patientId)),
    };
  }

  @Patch(':patientId')
  @RequirePermissions(PERMISSIONS.PATIENTS_MANAGE)
  @ApiOkResponse({ type: PatientEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's patient).",
  })
  @ApiConflictResponse({ description: VERSION_CONFLICT_NOTE })
  async update(
    @Param() params: PatientIdParams,
    @Body() dto: UpdatePatientDto,
  ) {
    return {
      data: toPatientResponse(
        await this.records.updatePatient({ patientId: params.patientId, dto }),
      ),
    };
  }

  @Post(':patientId/archive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.PATIENTS_MANAGE)
  @ApiOperation({
    summary: 'Archive a patient (hidden from lists, never deleted)',
  })
  @ApiOkResponse({ type: PatientEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's patient).",
  })
  @ApiConflictResponse({
    description: `CONFLICT: already archived. ${VERSION_CONFLICT_NOTE}`,
  })
  async archive(
    @Param() params: PatientIdParams,
    @Body() dto: ArchivePatientDto,
  ) {
    return {
      data: toPatientResponse(
        await this.records.archivePatient({
          patientId: params.patientId,
          dto,
        }),
      ),
    };
  }

  @Post(':patientId/unarchive')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.PATIENTS_MANAGE)
  @ApiOkResponse({ type: PatientEnvelope })
  @ApiNotFoundResponse({
    description: "NOT_FOUND (also for another clinic's patient).",
  })
  @ApiConflictResponse({
    description: `CONFLICT: not archived. ${VERSION_CONFLICT_NOTE}`,
  })
  async unarchive(
    @Param() params: PatientIdParams,
    @Body() dto: UnarchivePatientDto,
  ) {
    return {
      data: toPatientResponse(
        await this.records.unarchivePatient({
          patientId: params.patientId,
          dto,
        }),
      ),
    };
  }
}
