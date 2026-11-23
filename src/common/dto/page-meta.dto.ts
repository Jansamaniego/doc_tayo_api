import { ApiProperty } from '@nestjs/swagger';
import type { PageMeta } from './api-response.js';

/** OpenAPI shape of `meta` in every paginated envelope (one schema, shared). */
export class PageMetaResponse implements PageMeta {
  @ApiProperty() page!: number;
  @ApiProperty() pageSize!: number;
  @ApiProperty() totalItems!: number;
  @ApiProperty() totalPages!: number;
}
