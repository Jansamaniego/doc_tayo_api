import { ApiProperty } from '@nestjs/swagger';

export class RoleResponse {
  @ApiProperty({ format: 'uuid' }) id!: string;
  @ApiProperty({ example: 'doctor', description: 'Stable machine key.' })
  key!: string;
  @ApiProperty({ example: 'Doctor' }) name!: string;
  @ApiProperty() isSystem!: boolean;
  @ApiProperty({ type: [String], example: ['branches.read', 'tenant.read'] })
  permissions!: string[];
  @ApiProperty({
    description:
      'Whether the caller may give this role through `PATCH /members/:id` (owner: owners only).',
  })
  assignable!: boolean;
}

export class RoleListEnvelope {
  @ApiProperty({ type: [RoleResponse] }) data!: RoleResponse[];
}

export class PermissionResponse {
  @ApiProperty({ example: 'members.read' }) key!: string;
  @ApiProperty() description!: string;
}

export class PermissionListEnvelope {
  @ApiProperty({ type: [PermissionResponse] }) data!: PermissionResponse[];
}
