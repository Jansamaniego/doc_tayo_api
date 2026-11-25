import { Module } from '@nestjs/common';
import { IdempotencyModule } from '@nestjs/idempotency';
import { RequestContext } from '../../context/request-context.js';
import { PostgresIdempotencyStore } from './postgres-idempotency.store.js';

/**
 * `Idempotency-Key` for routes marked with `@IdempotentRoute()` (plans/04 §7.5).
 * Keys are optional, remembered for 24 hours, and scoped to the signed-in user
 * and clinic, so two callers never share a record.
 */
@Module({
  imports: [
    IdempotencyModule.forRootAsync({
      inject: [RequestContext],
      useFactory: (context: RequestContext) => ({
        header: 'Idempotency-Key',
        required: false,
        ttl: '24h',
        lockTtl: '60s',
        // Runs after the guards, so the user and clinic are already verified.
        scope: () =>
          `${context.tenantId ?? 'no-clinic'}:${context.requireUser()}`,
        // Only successes are remembered. A failed request created nothing, so the
        // retry simply runs again and gets its real error: storing a failure would
        // replay it as Nest's generic exception and lose our error `code`.
        storeIf: (status: number) => status < 300,
      }),
    }),
  ],
  providers: [PostgresIdempotencyStore],
})
export class ApiIdempotencyModule {}
