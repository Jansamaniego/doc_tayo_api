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
import { RequirePermissions } from '../../common/decorators/require-permissions.decorator.js';
import { PERMISSIONS } from '../access-control/catalog.js';
import {
  CreateServiceDto,
  ListServicesQuery,
  ServiceEnvelope,
  ServiceIdParams,
  ServiceListEnvelope,
  UpdateServiceDto,
  toServiceResponse,
} from './dto/service.dto.js';
import { ServiceCatalogService } from './services.service.js';

const NOT_FOUND_NOTE = "NOT_FOUND (also for another clinic's record).";
const NAME_TAKEN_NOTE =
  'CONFLICT_UNIQUE: the clinic already has a service with this name, ignoring case.';

@ApiTags('services')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({
  description:
    'FORBIDDEN, TENANT_NOT_SELECTED, TENANT_SUSPENDED, TENANT_DEACTIVATED or TENANT_ACCESS_DENIED',
})
@Controller({ path: 'services', version: '1' })
export class ServicesController {
  constructor(private readonly catalog: ServiceCatalogService) {}

  @Get()
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({
    summary: "The clinic's services",
    description: 'By name. Active ones only unless `includeInactive=true`.',
  })
  @ApiOkResponse({ type: ServiceListEnvelope })
  async list(@Query() query: ListServicesQuery) {
    const { services, meta } = await this.catalog.listServices(query);
    return { data: services.map(toServiceResponse), meta };
  }

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @RequirePermissions(PERMISSIONS.SERVICES_MANAGE)
  @ApiOperation({ summary: 'Add a service' })
  @ApiCreatedResponse({ type: ServiceEnvelope })
  @ApiConflictResponse({ description: NAME_TAKEN_NOTE })
  async create(@Body() dto: CreateServiceDto) {
    return {
      data: toServiceResponse(await this.catalog.createService(dto)),
    };
  }

  @Get(':serviceId')
  @RequirePermissions(PERMISSIONS.SERVICES_READ)
  @ApiOperation({ summary: 'One service, inactive ones included' })
  @ApiOkResponse({ type: ServiceEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  async get(@Param() params: ServiceIdParams) {
    return {
      data: toServiceResponse(await this.catalog.getService(params.serviceId)),
    };
  }

  @Patch(':serviceId')
  @RequirePermissions(PERMISSIONS.SERVICES_MANAGE)
  @ApiOperation({ summary: 'Edit, deactivate or reactivate a service' })
  @ApiOkResponse({ type: ServiceEnvelope })
  @ApiNotFoundResponse({ description: NOT_FOUND_NOTE })
  @ApiConflictResponse({ description: NAME_TAKEN_NOTE })
  async update(
    @Param() params: ServiceIdParams,
    @Body() dto: UpdateServiceDto,
  ) {
    return {
      data: toServiceResponse(
        await this.catalog.updateService({
          serviceId: params.serviceId,
          dto,
        }),
      ),
    };
  }
}
