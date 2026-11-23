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
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { PlatformAdmin } from '../../common/decorators/platform-admin.decorator.js';
import { AdminTenantsService } from './admin-tenants.service.js';
import {
  AdminTenantDetailEnvelope,
  AdminTenantEnvelope,
  AdminTenantListEnvelope,
  CreateTenantDto,
  ListTenantsQuery,
  TenantIdParams,
  TenantStatusDto,
} from './dto/admin.dto.js';

@ApiTags('admin')
@ApiUnauthorizedResponse({ description: 'UNAUTHENTICATED' })
@ApiForbiddenResponse({ description: 'FORBIDDEN: not a platform admin.' })
@PlatformAdmin()
@Controller({ path: 'admin/tenants', version: '1' })
export class AdminTenantsController {
  constructor(private readonly tenants: AdminTenantsService) {}

  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiCreatedResponse({
    type: AdminTenantEnvelope,
    description:
      'Clinic onboarded: roles, default branch, owner membership; the owner gets a setup link (new account) or a notice (existing account).',
  })
  @ApiConflictResponse({ description: 'CONFLICT_UNIQUE: the slug is taken.' })
  async create(@Body() dto: CreateTenantDto) {
    return { data: await this.tenants.createTenant(dto) };
  }

  @Get()
  @ApiOkResponse({ type: AdminTenantListEnvelope })
  list(@Query() query: ListTenantsQuery) {
    return this.tenants.listTenants(query);
  }

  @Get(':tenantId')
  @ApiOkResponse({ type: AdminTenantDetailEnvelope })
  @ApiNotFoundResponse({ description: 'NOT_FOUND' })
  async get(@Param() params: TenantIdParams) {
    return { data: await this.tenants.getTenant(params.tenantId) };
  }

  @Patch(':tenantId/status')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiNoContentResponse({
    description: 'Status changed; members see it on their next request.',
  })
  @ApiNotFoundResponse({ description: 'NOT_FOUND' })
  @ApiConflictResponse({
    description:
      'CONFLICT: not allowed from the current status (deactivation is one-way).',
  })
  async changeStatus(
    @Param() params: TenantIdParams,
    @Body() dto: TenantStatusDto,
  ): Promise<void> {
    await this.tenants.changeTenantStatus(params.tenantId, dto.status);
  }
}
