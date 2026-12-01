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
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { IdempotentRoute } from '../../common/decorators/idempotent-route.decorator.js';
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import { EncounterDraftingService } from './drafting/encounter-drafting.service.js';
import {
  AmendEncounterDto,
  EncounterEnvelope,
  EncounterIdParams,
  EncounterSummaryListEnvelope,
  EncounterVersionDto,
  ListEncountersQuery,
  SaveEncounterDraftDto,
  StartEncounterDto,
  toEncounterResponse,
  toEncounterSummaryResponse,
  VoidEncounterDto,
} from './dto/encounter.dto.js';
import { EncounterAmendmentsService } from './lifecycle/encounter-amendments.service.js';
import { EncounterSigningService } from './lifecycle/encounter-signing.service.js';
import { EncounterVoidingService } from './lifecycle/encounter-voiding.service.js';
import { EncounterQueriesService } from './records/encounter-queries.service.js';
import { EncounterStartService } from './starting/encounter-start.service.js';

export const ENCOUNTER_NOT_FOUND_NOTE =
  "NOT_FOUND (also for another clinic's consultation).";
export const DRAFT_WRITE_CONFLICT_NOTE =
  'RECORD_FINALIZED: the consultation is signed or voided; stop saving and reload. CONFLICT: a list is full (20).';

@ApiTags('encounters')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN (medical records are for clinical roles only), TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'encounters', version: '1' })
export class EncountersController {
  constructor(
    private readonly starting: EncounterStartService,
    private readonly drafting: EncounterDraftingService,
    private readonly signing: EncounterSigningService,
    private readonly amendments: EncounterAmendmentsService,
    private readonly voiding: EncounterVoidingService,
    private readonly queries: EncounterQueriesService,
  ) {}

  @Get()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary:
      "Find consultations: an appointment's, or a practitioner's (e.g. unsigned drafts)",
    description:
      'Send at least one of `appointmentId`, `practitionerMembershipId`, `status`. The rows hold no clinical text and this read is not logged. Newest first.',
  })
  @ApiOkResponse({ type: EncounterSummaryListEnvelope })
  async list(@Query() query: ListEncountersQuery) {
    const { encounters, meta } = await this.queries.listEncounters(query);
    return { data: encounters.map(toEncounterSummaryResponse), meta };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Start a consultation',
    description:
      'For a checked-in appointment (or walk-in) of this patient at this branch, or without an appointment. One consultation per appointment unless the first was voided. Send an `Idempotency-Key` so a double tap does not start two.',
  })
  @ApiCreatedResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({
    description:
      "NOT_FOUND: unknown or another clinic's patient, branch, practitioner or appointment.",
  })
  @ApiConflictResponse({
    description:
      'PATIENT_ARCHIVED; CONFLICT (the appointment is not checked in, is another visit, or already has a consultation); IDEMPOTENCY_KEY_IN_USE.',
  })
  @ApiUnprocessableEntityResponse({
    description: 'NOT_A_PRACTITIONER or IDEMPOTENCY_KEY_REUSED.',
  })
  async start(@Body() dto: StartEncounterDto) {
    return {
      data: toEncounterResponse(await this.starting.startEncounter(dto)),
    };
  }

  @Get(':encounterId')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_READ)
  @ApiOperation({
    summary: 'The whole consultation record',
    description:
      'Notes, vital signs, diagnoses and amendments, in any status. Every read is logged with who read it; if it cannot be logged the read fails.',
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiInternalServerErrorResponse({
    description: 'INTERNAL_ERROR, also when the read could not be logged.',
  })
  async get(@Param() params: EncounterIdParams) {
    return {
      data: toEncounterResponse(
        await this.queries.getEncounter(params.encounterId),
      ),
    };
  }

  @Patch(':encounterId')
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_INTAKE)
  @ApiOperation({
    summary: 'Save the draft (autosave)',
    description:
      'Only the fields sent change; send `version` every time and keep the one in the answer. The chief complaint needs `encounters.intake`; the four SOAP notes and handing over to another practitioner also need `encounters.document` (403 FORBIDDEN otherwise). A save that changes nothing keeps the version.',
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description:
      'RECORD_FINALIZED: signed or voided, stop saving. VERSION_CONFLICT: saved elsewhere first; reload and merge.',
  })
  @ApiUnprocessableEntityResponse({ description: 'NOT_A_PRACTITIONER.' })
  async save(
    @Param() params: EncounterIdParams,
    @Body() dto: SaveEncounterDraftDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.drafting.saveEncounterDraft({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }

  @Post(':encounterId/sign')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_SIGN)
  @ApiOperation({
    summary: 'Sign the consultation',
    description:
      'Only its own practitioner, with an assessment or a diagnosis. Issues the prescription, if there is one (its number and a copy of the doctor, clinic and patient details as they are now). Completes a checked-in appointment. Irreversible: afterwards only amendments can be added.',
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description:
      'VERSION_CONFLICT: changed since you read it (reload and check what you sign). CONFLICT: not a draft.',
  })
  @ApiUnprocessableEntityResponse({
    description:
      "ENCOUNTER_INCOMPLETE. PRESCRIBER_DETAILS_MISSING: there is a prescription and the doctor's profile lacks a detail it must show (`details` names the profile field).",
  })
  async sign(
    @Param() params: EncounterIdParams,
    @Body() dto: EncounterVersionDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.signing.signEncounter({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }

  @Post(':encounterId/amendments')
  @HttpCode(HttpStatus.CREATED)
  @IdempotentRoute()
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_SIGN)
  @ApiOperation({
    summary: 'Add an amendment to a signed consultation',
    description:
      'A correction or addition shown beside the record, which itself never changes. Permanent: send an `Idempotency-Key`.',
  })
  @ApiCreatedResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description: 'CONFLICT: not signed. IDEMPOTENCY_KEY_IN_USE.',
  })
  async amend(
    @Param() params: EncounterIdParams,
    @Body() dto: AmendEncounterDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.amendments.amendEncounter({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }

  @Post(':encounterId/void')
  @HttpCode(HttpStatus.OK)
  @RequirePermissions(PERMISSIONS.ENCOUNTERS_SIGN)
  @ApiOperation({
    summary: 'Void a draft started by mistake',
    description:
      'With a reason; never deleted. The appointment stays checked in, so a new consultation can be started for it.',
  })
  @ApiOkResponse({ type: EncounterEnvelope })
  @ApiNotFoundResponse({ description: ENCOUNTER_NOT_FOUND_NOTE })
  @ApiConflictResponse({
    description: 'VERSION_CONFLICT; CONFLICT: not a draft.',
  })
  async void(
    @Param() params: EncounterIdParams,
    @Body() dto: VoidEncounterDto,
  ) {
    return {
      data: toEncounterResponse(
        await this.voiding.voidEncounter({
          encounterId: params.encounterId,
          dto,
        }),
      ),
    };
  }
}
