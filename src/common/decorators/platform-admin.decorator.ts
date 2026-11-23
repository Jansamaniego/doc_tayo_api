import { SetMetadata } from '@nestjs/common';

export const IS_PLATFORM_ADMIN_KEY = 'doctayo:platformAdmin';

/**
 * Platform operator routes (`/api/v1/admin/*`): authenticated, no tenant, and
 * the user's `platform_role` must be `platform_admin` (PlatformAdminGuard).
 * Grants nothing on tenant routes.
 */
export const PlatformAdmin = () => SetMetadata(IS_PLATFORM_ADMIN_KEY, true);
