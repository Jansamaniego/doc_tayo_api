import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient } from '../src/generated/prisma/client.js';
import { createOwnerClient, raw, resetTenancyData } from './support/db.js';

const hash = () => createHash('sha256').update(randomBytes(32)).digest('hex');
const CHECK = /check constraint|23514/i;

/** Phase 4 schema (plans/03 §4), against the migrated test database. */
describe('user management schema (real PostgreSQL)', () => {
  let owner: PrismaClient;

  beforeAll(() => {
    owner = createOwnerClient();
  });
  afterAll(() => owner.$disconnect());
  beforeEach(() => resetTenancyData(owner));

  const insertToken = (userId: string, type: string, newEmail: string | null) =>
    owner.$executeRawUnsafe(
      `INSERT INTO user_tokens (id, user_id, type, token_hash, expires_at, new_email)
       VALUES (gen_random_uuid(), $1::uuid, $2::user_token_type, $3, now() + interval '30 minutes', $4)`,
      userId,
      type,
      hash(),
      newEmail,
    );

  it('accepts an email_change token that carries the new address', async () => {
    const user = await raw.user(owner, 'a@example.com');
    await expect(
      insertToken(user, 'email_change', 'new@example.com'),
    ).resolves.toBe(1);
  });

  it('rejects an email_change token without the new address', async () => {
    const user = await raw.user(owner, 'a@example.com');
    await expect(insertToken(user, 'email_change', null)).rejects.toThrow(
      CHECK,
    );
  });

  it('rejects a new address on any other token type', async () => {
    const user = await raw.user(owner, 'a@example.com');
    await expect(
      insertToken(user, 'password_reset', 'new@example.com'),
    ).rejects.toThrow(CHECK);
    await expect(insertToken(user, 'password_reset', null)).resolves.toBe(1);
  });

  it('inserted the member-administration permissions', async () => {
    const rows = await owner.$queryRawUnsafe<{ key: string }[]>(
      `SELECT key FROM permissions WHERE key IN ('members.read', 'members.manage') ORDER BY key`,
    );
    expect(rows.map((r) => r.key)).toEqual(['members.manage', 'members.read']);
  });
});
