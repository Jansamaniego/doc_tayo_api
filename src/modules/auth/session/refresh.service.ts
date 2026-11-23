import { Inject, Injectable, Logger } from '@nestjs/common';
import type { ConfigType } from '@nestjs/config';
import { DomainError } from '../../../common/errors/domain-error.js';
import { Clock } from '../../../common/security/clock.js';
import { generateToken, hashToken } from '../../../common/security/token.js';
import { authConfig } from '../../../config/configuration.js';
import type { UserStatus } from '../../../generated/prisma/client.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { AuditService } from '../../audit/audit.service.js';
import { AccessTokenService } from './access-token.service.js';

export interface RotatedSession {
  accessToken: string;
  expiresIn: number;
  refreshToken: string;
  userId: string;
  sessionId: string;
  activeTenantId: string | null;
  absoluteExpiresAt: Date;
}

interface TokenRow {
  token_id: string;
  rotated_at: Date | null;
  token_expires_at: Date;
  session_id: string;
  user_id: string;
  active_tenant_id: string | null;
  revoked_at: Date | null;
  idle_expires_at: Date;
  absolute_expires_at: Date;
  user_status: UserStatus;
}

type Outcome =
  | {
      kind: 'rotated';
      session: Omit<RotatedSession, 'accessToken' | 'expiresIn'>;
    }
  | { kind: 'reuse' }
  | { kind: 'invalid' };

/**
 * Refresh-token rotation with reuse detection (plans/02-authentication.md §6.2).
 * One session is one token family: presenting any token that was already
 * rotated revokes the whole session. There is no grace window (D10), so two
 * concurrent refreshes with one token make the second one a reuse.
 */
@Injectable()
export class RefreshService {
  private readonly logger = new Logger(RefreshService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly clock: Clock,
    private readonly audit: AuditService,
    private readonly accessTokens: AccessTokenService,
    @Inject(authConfig.KEY)
    private readonly config: ConfigType<typeof authConfig>,
  ) {}

  /** The session's user agent and IP are recorded at login only (plans/02 §19, deviation 13). */
  async rotate(presentedToken: string): Promise<RotatedSession> {
    if (!presentedToken) throw new DomainError('UNAUTHENTICATED');
    const tokenHash = hashToken(presentedToken);
    const now = this.clock.now();

    // The transaction COMMITS the reuse revocation before we throw, otherwise
    // the throw would roll the revocation back.
    const outcome = await this.prisma.$transaction(
      async (tx): Promise<Outcome> => {
        const tokenRows = await tx.$queryRaw<TokenRow[]>`
          SELECT rt.id AS token_id, rt.rotated_at, rt.expires_at AS token_expires_at,
                 s.id AS session_id, s.user_id, s.active_tenant_id, s.revoked_at,
                 s.idle_expires_at, s.absolute_expires_at, u.status::text AS user_status
          FROM refresh_tokens rt
          JOIN sessions s ON s.id = rt.session_id
          JOIN users u ON u.id = s.user_id
          WHERE rt.token_hash = ${tokenHash}
          FOR UPDATE OF rt`;
        const presentedTokenRow = tokenRows[0];
        if (!presentedTokenRow) return { kind: 'invalid' };

        if (presentedTokenRow.rotated_at) {
          if (!presentedTokenRow.revoked_at) {
            await tx.session.updateMany({
              where: { id: presentedTokenRow.session_id, revokedAt: null },
              data: { revokedAt: now, revokedReason: 'refresh_reuse' },
            });
            await this.audit.recordAccountEvent(tx, {
              action: 'auth.refresh_reuse_detected',
              userId: presentedTokenRow.user_id,
              entityType: 'session',
              entityId: presentedTokenRow.session_id,
            });
          }
          return { kind: 'reuse' };
        }

        if (
          presentedTokenRow.revoked_at ||
          presentedTokenRow.user_status !== 'active' ||
          presentedTokenRow.token_expires_at <= now ||
          presentedTokenRow.idle_expires_at <= now ||
          presentedTokenRow.absolute_expires_at <= now
        ) {
          return { kind: 'invalid' };
        }

        const refreshToken = generateToken();
        await tx.refreshToken.update({
          where: { id: presentedTokenRow.token_id },
          data: { rotatedAt: now },
        });
        await tx.refreshToken.create({
          data: {
            sessionId: presentedTokenRow.session_id,
            tokenHash: hashToken(refreshToken),
            expiresAt: presentedTokenRow.absolute_expires_at,
          },
        });
        const idle = new Date(
          now.getTime() + this.config.session.idleTtlSeconds * 1000,
        );
        await tx.session.update({
          where: { id: presentedTokenRow.session_id },
          data: {
            lastUsedAt: now,
            idleExpiresAt:
              idle < presentedTokenRow.absolute_expires_at
                ? idle
                : presentedTokenRow.absolute_expires_at,
          },
        });
        return {
          kind: 'rotated',
          session: {
            refreshToken,
            userId: presentedTokenRow.user_id,
            sessionId: presentedTokenRow.session_id,
            activeTenantId: presentedTokenRow.active_tenant_id,
            absoluteExpiresAt: presentedTokenRow.absolute_expires_at,
          },
        };
      },
    );

    if (outcome.kind === 'reuse') {
      // Security event: ids only, never a token.
      this.logger.warn({ message: 'refresh token reuse detected' });
      throw new DomainError('UNAUTHENTICATED');
    }
    if (outcome.kind === 'invalid') throw new DomainError('UNAUTHENTICATED');

    const { token, expiresIn } = await this.accessTokens.sign(outcome.session);
    return { ...outcome.session, accessToken: token, expiresIn };
  }
}
